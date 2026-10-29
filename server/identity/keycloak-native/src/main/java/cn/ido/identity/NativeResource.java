package cn.ido.identity;

import java.net.URI;
import java.net.URLDecoder;
import java.nio.charset.StandardCharsets;
import java.security.SecureRandom;
import java.util.Base64;
import java.util.HashMap;
import java.util.Map;
import java.util.Set;
import jakarta.ws.rs.Consumes;
import jakarta.ws.rs.POST;
import jakarta.ws.rs.Path;
import jakarta.ws.rs.Produces;
import jakarta.ws.rs.core.MultivaluedMap;
import jakarta.ws.rs.core.Response;
import org.keycloak.authentication.AuthenticationProcessor;
import org.keycloak.common.util.Time;
import org.keycloak.events.EventBuilder;
import org.keycloak.events.EventType;
import org.keycloak.models.ClientModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.RealmModel;
import org.keycloak.models.utils.AuthenticationFlowResolver;
import org.keycloak.protocol.oidc.OIDCLoginProtocol;
import org.keycloak.protocol.oidc.utils.AuthorizeClientUtil;
import org.keycloak.sessions.AuthenticationSessionModel;

/** Private gateway only; no public-client password grant.
 * Reuses the browser flow's factor policy with JSON presentation replacements. Two first factors: the password,
 * or (proof=sms, only for a gateway marked ido.native.sms-gateway) a phone the gateway has just verified by SMS.
 */
@jakarta.ws.rs.ext.Provider
public final class NativeResource {
    private static final SecureRandom RANDOM = new SecureRandom();
    private static final Set<String> FIELDS = Set.of("client_id", "client_secret", "target_client_id", "login_hint", "password",
        "code_challenge", "code_challenge_method", "auth_session", "otp", "response_type", "scope", "proof");
    private final KeycloakSession session;
    NativeResource(KeycloakSession session) { this.session = session; }

    @POST @Path("challenge") @Consumes("application/x-www-form-urlencoded") @Produces("application/json")
    public Response challenge() {
        RealmModel realm = session.getContext().getRealm();
        if (!"true".equals(realm.getAttribute("ido.native.enabled"))) return NativeForms.error("temporarily_unavailable", 503);
        URI base = session.getContext().getUri().getBaseUri();
        boolean localTest = "true".equals(realm.getAttribute("ido.native.local-test"))
            && "http".equals(base.getScheme()) && Set.of("127.0.0.1", "localhost", "::1").contains(base.getHost());
        if (!"https".equals(base.getScheme()) && !localTest) return NativeForms.error("invalid_request", 400);
        if (session.getContext().getRequestHeaders().getHeaderString("Cookie") != null) return NativeForms.error("invalid_request", 400);
        EventBuilder event = new EventBuilder(realm, session, session.getContext().getConnection()).event(EventType.LOGIN);
        ClientModel gateway;
        try {
            gateway = AuthorizeClientUtil.authorizeClient(session, event, null).getClient();
            if (gateway.isPublicClient() || !"true".equals(gateway.getAttribute("ido.native.gateway")))
                return NativeForms.error("invalid_client", 401);
        } catch (RuntimeException error) { return NativeForms.error("invalid_client", 401); }
        AuthenticationSessionModel auth = null;
        try {
            var form = session.getContext().getHttpRequest().getDecodedFormParameters();
            if (!validForm(form)) return NativeForms.error("invalid_request", 400);
            String targetId = gateway.getAttribute("ido.native.target-client");
            ClientModel target = targetId == null ? null : realm.getClientByClientId(targetId);
            if (target == null || !target.isEnabled() || !target.isPublicClient() || !target.isStandardFlowEnabled()
                || !targetId.equals(form.getFirst("target_client_id"))) return NativeForms.error("unauthorized_client", 400);
            String redirect = target.getAttribute("ido.native.redirect-uri");
            if (redirect == null || !target.getRedirectUris().contains(redirect) || redirect.contains("*")
                || URI.create(redirect).getQuery() != null || URI.create(redirect).getFragment() != null)
                return NativeForms.error("unauthorized_client", 400);
            String handle = form.getFirst("auth_session");
            boolean starting = handle == null;
            boolean sms;
            int deadline;
            Map<String, String> notes = null;
            if (starting) {
                String proof = form.getFirst("proof");
                sms = "sms".equals(proof);
                if (proof != null && !sms) return NativeForms.error("invalid_request", 400);
                if (sms && !"true".equals(gateway.getAttribute("ido.native.sms-gateway"))) return NativeForms.error("unauthorized_client", 400);
                String password = form.getFirst("password");
                if (!matches(form.getFirst("code_challenge"), "[A-Za-z0-9_-]{43}") || !"S256".equals(form.getFirst("code_challenge_method"))
                    || !matches(form.getFirst("login_hint"), "\\+861[3-9][0-9]{9}")
                    || (sms ? password != null : password == null || password.isEmpty() || password.length() > 4096))
                    return NativeForms.error("invalid_request", 400);
            } else {
                if (!matches(handle, "[A-Za-z0-9_-]{43}") || !matches(form.getFirst("otp"), "[0-9]{6,8}") || form.getFirst("proof") != null)
                    return NativeForms.error("invalid_session", 400);
                // Removal is cluster-atomic according to SingleUseObjectProvider's contract.
                notes = session.singleUseObjects().remove(key(realm, handle));
                if (notes == null || !gateway.getId().equals(notes.get("gateway")) || !target.getId().equals(notes.get("client")))
                    return NativeForms.error("invalid_session", 400);
                sms = "sms".equals(notes.get("mode"));
            }
            var nativeFlow = realm.getFlowByAlias(target.getAttribute(sms ? "ido.native.sms-flow" : "ido.native.flow"));
            if (nativeFlow == null) return NativeForms.error("temporarily_unavailable", 503);
            if (starting) {
                auth = session.authenticationSessions().createRootAuthenticationSession(realm).createAuthenticationSession(target);
                deadline = Time.currentTime() + 300;
                auth.setProtocol(OIDCLoginProtocol.LOGIN_PROTOCOL);
                auth.setAction(AuthenticationSessionModel.Action.AUTHENTICATE.name());
                auth.setRedirectUri(redirect);
                auth.setClientNote(OIDCLoginProtocol.REDIRECT_URI_PARAM, redirect);
                auth.setClientNote(OIDCLoginProtocol.ISSUER, org.keycloak.services.Urls.realmIssuer(base, realm.getName()));
                auth.setClientNote(OIDCLoginProtocol.RESPONSE_TYPE_PARAM, "code");
                auth.setClientNote(OIDCLoginProtocol.SCOPE_PARAM, "openid profile email");
                auth.setClientNote(OIDCLoginProtocol.STATE_PARAM, random());
                auth.setClientNote(OIDCLoginProtocol.NONCE_PARAM, random());
                auth.setClientNote(OIDCLoginProtocol.CODE_CHALLENGE_PARAM, form.getFirst("code_challenge"));
                auth.setClientNote(OIDCLoginProtocol.CODE_CHALLENGE_METHOD_PARAM, "S256");
                // A verified phone binding resolves an existing UUID; never creates a user.
                var users = session.users().searchForUserByUserAttributeStream(realm, "phone_number", form.getFirst("login_hint"))
                    .filter(user -> "true".equals(user.getFirstAttribute("phone_number_verified"))).limit(2).toList();
                auth.setAuthNote("ido.native.phone", form.getFirst("login_hint"));
                auth.setAuthNote("ido.native.user", users.size() == 1 ? users.getFirst().getId() : "unbound");
                auth.setAuthNote("ido.native.mode", sms ? "sms" : "password");
                // The SMS gateway has proven the phone, so it may learn that the phone has no account (and register
                // it after consent). The password mode never reveals that.
                if (sms && users.size() != 1) {
                    discard(realm, auth);
                    return users.isEmpty() ? NativeForms.error("unregistered_phone", 404) : NativeForms.error("invalid_grant", 400);
                }
                if (!sms) form.putSingle("username", users.size() == 1 ? users.getFirst().getUsername() : "invalid-native-" + random());
            } else {
                deadline = Integer.parseInt(notes.get("deadline"));
                var root = session.authenticationSessions().getRootAuthenticationSession(realm, notes.get("root"));
                if (root == null) return NativeForms.error("invalid_session", 400);
                auth = root.getAuthenticationSession(target, notes.get("tab"));
                if (auth == null) return NativeForms.error("invalid_session", 400);
                if (deadline <= Time.currentTime()) { discard(realm, auth); return NativeForms.error("invalid_session", 400); }
            }
            session.getContext().setClient(target);
            session.getContext().setAuthenticationSession(auth);
            if (!NativeFlowPolicy.equivalent(realm, AuthenticationFlowResolver.resolveBrowserFlow(auth).getId(), nativeFlow.getId(),
                    sms ? NativeFlowPolicy.SMS : NativeFlowPolicy.PASSWORD)) {
                discard(realm, auth); return NativeForms.error("temporarily_unavailable", 503);
            }
            AuthenticationProcessor processor = new NativeAuthenticationProcessor().setRealm(realm).setSession(session)
                .setAuthenticationSession(auth).setConnection(session.getContext().getConnection()).setEventBuilder(event)
                .setUriInfo(session.getContext().getUri()).setRequest(session.getContext().getHttpRequest())
                .setFlowId(nativeFlow.getId()).setFlowPath("authenticate").setBrowserFlow(true);
            String state = auth.getClientNote(OIDCLoginProtocol.STATE_PARAM);
            Response result;
            if (starting) {
                result = processor.authenticate();
                // Submit the supplied password only to the password step selected by the flow.
                if (!sms && challengeIs(result, "password")) result = processor.authenticationAction(auth.getAuthNote(AuthenticationProcessor.CURRENT_AUTHENTICATION_EXECUTION));
            } else result = processor.authenticationAction(auth.getAuthNote(AuthenticationProcessor.CURRENT_AUTHENTICATION_EXECUTION));
            if (challengeIs(result, "totp")) {
                String next = random();
                int ttl = deadline - Time.currentTime();
                if (ttl <= 0) { discard(realm, auth); return NativeForms.error("invalid_session", 400); }
                session.singleUseObjects().put(key(realm, next), ttl, Map.of("root", auth.getParentSession().getId(), "tab", auth.getTabId(),
                    "client", target.getId(), "gateway", gateway.getId(), "deadline", Integer.toString(deadline), "mode", sms ? "sms" : "password"));
                return NativeForms.json(Map.of("error", "insufficient_authorization", "challenge", "totp", "auth_session", next, "expires_in", ttl), 403);
            }
            Response completed = codeResponse(result, redirect, state);
            if (completed != null) return completed;
            discard(realm, auth);
            if (result != null && result.getStatus() == 400) return NativeForms.error("invalid_grant", 400);
            return NativeForms.error("redirect_to_web", 403);
        } catch (org.keycloak.authentication.AuthenticationFlowException error) {
            if (auth != null) discard(realm, auth);
            return NativeForms.error("invalid_grant", 400);
        } catch (RuntimeException error) {
            if (auth != null) discard(realm, auth);
            org.jboss.logging.Logger.getLogger(NativeResource.class).warnf("Native authentication failed: %s at %s", error.getClass().getSimpleName(), error.getStackTrace().length == 0 ? "unknown" : error.getStackTrace()[0]);
            // Do not include request parameters, provider text or exception causes.
            return NativeForms.error("temporarily_unavailable", 503);
        }
    }
    private void discard(RealmModel realm, AuthenticationSessionModel auth) {
        session.authenticationSessions().removeRootAuthenticationSession(realm, auth.getParentSession());
    }
    private static boolean validForm(MultivaluedMap<String, String> form) {
        return form.size() <= FIELDS.size() && form.entrySet().stream().allMatch(entry -> FIELDS.contains(entry.getKey())
            && entry.getValue().size() == 1 && entry.getValue().getFirst() != null && entry.getValue().getFirst().length() <= 4096);
    }
    private static boolean matches(String value, String pattern) { return value != null && value.matches(pattern); }
    private static String key(RealmModel realm, String handle) { return "ido-native:" + realm.getId() + ":" + handle; }
    private static String random() { byte[] value = new byte[32]; RANDOM.nextBytes(value); return Base64.getUrlEncoder().withoutPadding().encodeToString(value); }
    private static boolean challengeIs(Response response, String kind) {
        return response != null && response.getStatus() == 403 && response.getEntity() instanceof Map<?, ?> body
            && "insufficient_authorization".equals(body.get("error")) && kind.equals(body.get("challenge"));
    }
    static Response codeResponse(Response response, String redirect, String state) {
        if (response == null || response.getStatus() != 302 || response.getLocation() == null) return null;
        URI location = response.getLocation();
        String raw = location.toString(); int query = raw.indexOf('?');
        if (query < 0 || !raw.substring(0, query).equals(redirect) || location.getFragment() != null) return null;
        Map<String, String> parameters = new HashMap<>();
        for (String pair : location.getRawQuery().split("&")) {
            String[] parts = pair.split("=", 2);
            if (parts.length != 2) return null;
            String name = URLDecoder.decode(parts[0], StandardCharsets.UTF_8);
            if (parameters.put(name, URLDecoder.decode(parts[1], StandardCharsets.UTF_8)) != null) return null;
        }
        String code = parameters.get("code");
        if (!state.equals(parameters.get("state")) || parameters.containsKey("error") || code == null || code.isBlank()) return null;
        return NativeForms.json(Map.of("authorization_code", code), 200);
    }
}
