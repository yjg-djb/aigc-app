package cn.ido.identity;

import jakarta.ws.rs.core.Response;
import org.keycloak.authentication.AuthenticationProcessor;
import org.keycloak.authentication.AuthenticatorUtil;
import org.keycloak.models.credential.PasswordCredentialModel;

/** A successful alternative must not silently authenticate a different account, or skip the factor this
 * request was made for: the password, or (SMS mode, SMS gateway only) the gateway-verified phone step.
 */
final class NativeAuthenticationProcessor extends AuthenticationProcessor {
    @Override protected Response authenticationComplete() {
        var user = authenticationSession.getAuthenticatedUser();
        String phone = authenticationSession.getAuthNote("ido.native.phone");
        if (user == null || phone == null || !user.getId().equals(authenticationSession.getAuthNote("ido.native.user"))
            || !"true".equals(user.getFirstAttribute("phone_number_verified")) || !phone.equals(user.getFirstAttribute("phone_number"))
            || !factorSatisfied()) return NativeForms.error("invalid_grant", 400);
        var bound = session.users().searchForUserByUserAttributeStream(realm, "phone_number", phone)
            .filter(candidate -> "true".equals(candidate.getFirstAttribute("phone_number_verified"))).limit(2).toList();
        if (bound.size() != 1 || !bound.getFirst().getId().equals(user.getId())) return NativeForms.error("invalid_grant", 400);
        validateUser(user);
        // The original implementation evaluates required-action triggers,
        // consent, protocol completion and only then issues the standard code.
        return super.authenticationComplete();
    }
    private boolean factorSatisfied() {
        return "sms".equals(authenticationSession.getAuthNote("ido.native.mode"))
            ? "true".equals(authenticationSession.getAuthNote(NativeSmsFactory.SATISFIED))
            : "password".equals(authenticationSession.getAuthNote("ido.native.mode"))
                && AuthenticatorUtil.getAuthnCredentials(authenticationSession).contains(PasswordCredentialModel.TYPE);
    }
}
