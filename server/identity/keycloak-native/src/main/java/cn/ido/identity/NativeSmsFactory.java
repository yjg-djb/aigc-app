package cn.ido.identity;

import java.util.List;
import org.keycloak.Config;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.AuthenticationFlowError;
import org.keycloak.authentication.Authenticator;
import org.keycloak.authentication.AuthenticatorFactory;
import org.keycloak.models.AuthenticationExecutionModel;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.models.RealmModel;
import org.keycloak.models.UserModel;
import org.keycloak.provider.ProviderConfigProperty;

/** Stands in for the password step of the native SMS flow. It proves nothing itself: the native resource sets
 * the SMS mode only for an authenticated SMS gateway that has already consumed a code bound to this phone and
 * PKCE challenge. In any other flow (a browser flow, or a native request without that note) it fails.
 */
public final class NativeSmsFactory implements AuthenticatorFactory {
    static final String ID = "ido-native-sms";
    static final String SATISFIED = "ido.native.sms-satisfied";

    @Override public String getId() { return ID; }
    @Override public String getDisplayType() { return "IDO native SMS (gateway-verified phone)"; }
    @Override public String getHelpText() { return "Only for the IDO native SMS flow; never add to a browser flow."; }
    @Override public String getReferenceCategory() { return "ido-native-sms"; }
    @Override public boolean isConfigurable() { return false; }
    @Override public boolean isUserSetupAllowed() { return false; }
    @Override public AuthenticationExecutionModel.Requirement[] getRequirementChoices() {
        return new AuthenticationExecutionModel.Requirement[]{AuthenticationExecutionModel.Requirement.REQUIRED};
    }
    @Override public List<ProviderConfigProperty> getConfigProperties() { return List.of(); }
    @Override public void init(Config.Scope config) {}
    @Override public void postInit(KeycloakSessionFactory factory) {}
    @Override public void close() {}

    @Override public Authenticator create(KeycloakSession session) {
        return new Authenticator() {
            @Override public void authenticate(AuthenticationFlowContext context) {
                var auth = context.getAuthenticationSession();
                String id = auth.getAuthNote("ido.native.user");
                UserModel user = !"sms".equals(auth.getAuthNote("ido.native.mode")) || id == null || "unbound".equals(id)
                    ? null : context.getSession().users().getUserById(context.getRealm(), id);
                if (user == null || !user.isEnabled() || !"true".equals(user.getFirstAttribute("phone_number_verified"))
                    || !auth.getAuthNote("ido.native.phone").equals(user.getFirstAttribute("phone_number"))) {
                    context.failure(AuthenticationFlowError.INVALID_USER);
                    return;
                }
                context.setUser(user);
                auth.setAuthNote(SATISFIED, "true");
                context.success();
            }
            @Override public void action(AuthenticationFlowContext context) { context.failure(AuthenticationFlowError.INVALID_CREDENTIALS); }
            @Override public boolean requiresUser() { return false; }
            @Override public boolean configuredFor(KeycloakSession s, RealmModel realm, UserModel user) { return true; }
            @Override public void setRequiredActions(KeycloakSession s, RealmModel realm, UserModel user) {}
            @Override public void close() {}
        };
    }
}
