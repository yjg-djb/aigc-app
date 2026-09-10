package cn.ido.identity;

import org.keycloak.authentication.Authenticator;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.authentication.authenticators.browser.OTPFormAuthenticator;
import org.keycloak.authentication.authenticators.browser.OTPFormAuthenticatorFactory;
import org.keycloak.models.KeycloakSession;

public final class NativeOtpFactory extends OTPFormAuthenticatorFactory {
    @Override public String getId() { return "ido-native-otp"; }
    @Override public String getDisplayType() { return "IDO native OTP presentation"; }
    @Override public Authenticator create(KeycloakSession session) {
        return new OTPFormAuthenticator() {
            @Override public void authenticate(AuthenticationFlowContext context) { super.authenticate(NativeForms.wrap(context, "totp")); }
            @Override public void action(AuthenticationFlowContext context) { super.action(NativeForms.wrap(context, "totp")); }
        };
    }
}
