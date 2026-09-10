package cn.ido.identity;

import org.keycloak.authentication.Authenticator;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.authenticators.browser.UsernamePasswordForm;
import org.keycloak.authentication.authenticators.browser.UsernamePasswordFormFactory;
import org.keycloak.models.KeycloakSession;

public final class NativePasswordFactory extends UsernamePasswordFormFactory {
    @Override public String getId() { return "ido-native-password"; }
    @Override public String getDisplayType() { return "IDO native password presentation"; }
    @Override public Authenticator create(KeycloakSession session) {
        return new UsernamePasswordForm(session) {
            @Override public void authenticate(AuthenticationFlowContext context) { super.authenticate(NativeForms.wrap(context, "password")); }
            @Override public void action(AuthenticationFlowContext context) { super.action(NativeForms.wrap(context, "password")); }
        };
    }
}
