package cn.ido.identity;

import com.fasterxml.jackson.databind.JsonNode;
import com.fasterxml.jackson.databind.ObjectMapper;
import java.nio.file.Files;
import java.nio.file.LinkOption;
import java.nio.file.Path;
import java.util.HashMap;
import java.util.List;
import java.util.Map;
import java.util.Set;
import org.jboss.logging.Logger;
import org.keycloak.models.AuthenticationExecutionModel;
import org.keycloak.models.AuthenticationFlowModel;
import org.keycloak.models.AuthenticatorConfigModel;
import org.keycloak.models.ClientModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.models.PasswordPolicy;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;
import org.keycloak.models.utils.KeycloakModelUtils;
import org.keycloak.representations.userprofile.config.UPConfig;
import org.keycloak.services.managers.ClientManager;
import org.keycloak.services.managers.RealmManager;
import org.keycloak.userprofile.UserProfileProvider;

/** Startup reconciliation of the consumer realm for the native sign-in, from two mounted files: the reviewed setup
 * (IDO_NATIVE_SETUP, public) and the client secrets (IDO_NATIVE_SECRETS, server-only). One transaction; the realm
 * attribute ido.native.enabled is set last, so a failure leaves the native sign-in off and never blocks startup.
 * Idempotent: a second start changes nothing. Without the environment variables it does nothing.
 */
final class NativeRealmSetup {
    private static final Logger LOG = Logger.getLogger(NativeRealmSetup.class);
    private static final Set<String> SETUP = Set.of("realm", "mobileClient", "redirectUri", "gatewayClient", "accountsClient", "passwordPolicy", "enabled");
    private static final Set<String> SECRETS = Set.of("gatewaySecret", "accountsSecret");
    static final String PASSWORD_FLOW = "ido native password", SMS_FLOW = "ido native sms";
    private NativeRealmSetup() {}

    static void run(KeycloakSessionFactory factory) {
        String setupPath = System.getenv("IDO_NATIVE_SETUP"), secretsPath = System.getenv("IDO_NATIVE_SECRETS");
        if (setupPath == null && secretsPath == null) return;
        try {
            JsonNode setup = read(setupPath, SETUP), secrets = read(secretsPath, SECRETS);
            KeycloakModelUtils.runJobInTransaction(factory, session -> apply(session, setup, secrets));
            LOG.info("IDO native sign-in realm setup applied");
        } catch (RuntimeException | java.io.IOException error) {
            // Never log the files' content; the realm stays as it was (and the native sign-in off if it was off).
            LOG.warnf("IDO native sign-in realm setup not applied: %s", error.getClass().getSimpleName());
        }
    }

    private static JsonNode read(String path, Set<String> fields) throws java.io.IOException {
        if (path == null || !path.startsWith("/")) throw new IllegalStateException("path");
        Path file = Path.of(path);
        if (!Files.isRegularFile(file, LinkOption.NOFOLLOW_LINKS) || Files.size(file) > 8192) throw new IllegalStateException("file");
        JsonNode value = new ObjectMapper().readTree(Files.readAllBytes(file));
        if (value == null || !value.isObject() || value.size() != fields.size()) throw new IllegalStateException("shape");
        value.fieldNames().forEachRemaining(name -> { if (!fields.contains(name)) throw new IllegalStateException("shape"); });
        return value;
    }
    private static String text(JsonNode node, String field, String pattern) {
        JsonNode value = node.get(field);
        if (value == null || !value.isTextual() || !value.asText().matches(pattern)) throw new IllegalStateException(field);
        return value.asText();
    }

    static void apply(KeycloakSession session, JsonNode setup, JsonNode secrets) {
        RealmModel realm = session.realms().getRealmByName(text(setup, "realm", "(?:ido-candidate-[a-f0-9]{32}|ido-production)"));
        if (realm == null) throw new IllegalStateException("realm");
        session.getContext().setRealm(realm);
        String mobileId = text(setup, "mobileClient", "[\\w.-]{1,64}"), redirect = text(setup, "redirectUri", "[a-z][a-z0-9+.-]*://[\\w./-]+");
        String gatewayId = text(setup, "gatewayClient", "[\\w.-]{1,64}"), accountsId = text(setup, "accountsClient", "[\\w.-]{1,64}");
        String gatewaySecret = text(secrets, "gatewaySecret", "[\\x21-\\x7e]{32,256}"), accountsSecret = text(secrets, "accountsSecret", "[\\x21-\\x7e]{32,256}");
        if (!setup.get("enabled").isBoolean() || gatewayId.equals(accountsId) || gatewayId.equals(mobileId) || accountsId.equals(mobileId)) throw new IllegalStateException("setup");
        ClientModel mobile = realm.getClientByClientId(mobileId);
        if (mobile == null || !mobile.isPublicClient() || !mobile.isStandardFlowEnabled() || !mobile.getRedirectUris().contains(redirect)) throw new IllegalStateException("mobile");

        // Phone attributes are admin-managed (stored; never user-editable), email and names optional: a phone-only
        // account is complete, so Keycloak's VERIFY_PROFILE never stops it.
        UserProfileProvider profiles = session.getProvider(UserProfileProvider.class);
        UPConfig profile = profiles.getConfiguration();
        profile.setUnmanagedAttributePolicy(UPConfig.UnmanagedAttributePolicy.ADMIN_EDIT);
        profile.getAttributes().stream().filter(item -> Set.of("email", "firstName", "lastName").contains(item.getName())).forEach(item -> item.setRequired(null));
        profiles.setConfiguration(profile);
        realm.setPasswordPolicy(PasswordPolicy.parse(session, text(setup, "passwordPolicy", "[\\x20-\\x7e]{1,512}")));

        ClientModel gateway = confidential(realm, gatewayId, gatewaySecret, false);
        gateway.setAttribute("ido.native.gateway", "true");
        gateway.setAttribute("ido.native.sms-gateway", "true");
        gateway.setAttribute("ido.native.target-client", mobileId);
        ClientModel accounts = confidential(realm, accountsId, accountsSecret, true);
        if (!accounts.isServiceAccountsEnabled() || session.users().getServiceAccount(accounts) == null) new ClientManager(new RealmManager(session)).enableServiceAccount(accounts);
        UserModel account = session.users().getServiceAccount(accounts);
        ClientModel management = realm.getClientByClientId("realm-management");
        // Least privilege: no full scope; exactly these user-management roles are granted and mapped into its tokens.
        accounts.setFullScopeAllowed(false);
        for (String role : List.of("manage-users", "view-users", "query-users")) { account.grantRole(management.getRole(role)); accounts.addScopeMapping(management.getRole(role)); }

        AuthenticationFlowModel browser = realm.getBrowserFlow();
        mobile.setAttribute("ido.native.redirect-uri", redirect);
        mobile.setAttribute("ido.native.flow", ensureFlow(realm, browser, PASSWORD_FLOW, NativeFlowPolicy.PASSWORD).getAlias());
        mobile.setAttribute("ido.native.sms-flow", ensureFlow(realm, browser, SMS_FLOW, NativeFlowPolicy.SMS).getAlias());
        realm.setAttribute("ido.native.enabled", Boolean.toString(setup.get("enabled").asBoolean()));
    }

    private static ClientModel confidential(RealmModel realm, String clientId, String secret, boolean serviceAccount) {
        ClientModel client = realm.getClientByClientId(clientId);
        if (client == null) {
            client = realm.addClient(clientId); client.setProtocol("openid-connect");
            // What an admin-created client gets: the realm's default OIDC scopes ("roles" carries the service account's
            // realm-management roles into its token).
            for (boolean defaults : new boolean[]{true, false}) {
                ClientModel created = client;
                realm.getDefaultClientScopesStream(defaults).filter(scope -> "openid-connect".equals(scope.getProtocol())).forEach(scope -> created.addClientScope(scope, defaults));
            }
        }
        client.setEnabled(true); client.setPublicClient(false); client.setBearerOnly(false); client.setClientAuthenticatorType("client-secret");
        client.setStandardFlowEnabled(false); client.setImplicitFlowEnabled(false); client.setDirectAccessGrantsEnabled(false);
        client.setServiceAccountsEnabled(serviceAccount); client.setSecret(secret);
        return client;
    }

    /** The browser flow copied with the native presentations; kept while still equivalent, else rebuilt. */
    private static AuthenticationFlowModel ensureFlow(RealmModel realm, AuthenticationFlowModel browser, String alias, Map<String, String> presentation) {
        AuthenticationFlowModel existing = realm.getFlowByAlias(alias);
        if (existing != null && NativeFlowPolicy.equivalent(realm, browser.getId(), existing.getId(), presentation)) return existing;
        if (existing != null) delete(realm, existing);
        return copy(realm, browser, alias, presentation, true);
    }
    private static AuthenticationFlowModel copy(RealmModel realm, AuthenticationFlowModel source, String alias, Map<String, String> presentation, boolean top) {
        AuthenticationFlowModel flow = new AuthenticationFlowModel();
        flow.setAlias(alias); flow.setDescription("IDO native sign-in copy of " + source.getAlias()); flow.setProviderId(source.getProviderId());
        flow.setTopLevel(top); flow.setBuiltIn(false);
        flow = realm.addAuthenticationFlow(flow);
        for (AuthenticationExecutionModel execution : realm.getAuthenticationExecutionsStream(source.getId()).toList()) {
            AuthenticationExecutionModel copied = new AuthenticationExecutionModel();
            copied.setParentFlow(flow.getId()); copied.setRequirement(execution.getRequirement()); copied.setPriority(execution.getPriority());
            copied.setAuthenticatorFlow(execution.isAuthenticatorFlow());
            if (execution.getAuthenticatorConfig() != null) {
                AuthenticatorConfigModel original = realm.getAuthenticatorConfigById(execution.getAuthenticatorConfig()), config = new AuthenticatorConfigModel();
                config.setAlias(alias + " " + original.getAlias()); config.setConfig(new HashMap<>(original.getConfig()));
                copied.setAuthenticatorConfig(realm.addAuthenticatorConfig(config).getId());
            }
            if (execution.isAuthenticatorFlow()) {
                AuthenticationFlowModel sub = realm.getAuthenticationFlowById(execution.getFlowId());
                copied.setFlowId(copy(realm, sub, alias + " " + sub.getAlias(), presentation, false).getId());
            } else copied.setAuthenticator(presentation.getOrDefault(execution.getAuthenticator(), execution.getAuthenticator()));
            realm.addAuthenticatorExecution(copied);
        }
        return flow;
    }
    private static void delete(RealmModel realm, AuthenticationFlowModel flow) {
        for (AuthenticationExecutionModel execution : realm.getAuthenticationExecutionsStream(flow.getId()).toList()) {
            if (execution.isAuthenticatorFlow()) { AuthenticationFlowModel sub = realm.getAuthenticationFlowById(execution.getFlowId()); if (sub != null) delete(realm, sub); }
            realm.removeAuthenticatorExecution(execution);
            if (execution.getAuthenticatorConfig() != null) {
                AuthenticatorConfigModel config = realm.getAuthenticatorConfigById(execution.getAuthenticatorConfig());
                if (config != null) realm.removeAuthenticatorConfig(config);
            }
        }
        realm.removeAuthenticationFlow(flow);
    }
}
