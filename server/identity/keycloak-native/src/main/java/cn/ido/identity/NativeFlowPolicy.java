package cn.ido.identity;

import java.util.HashSet;
import java.util.List;
import java.util.Map;
import java.util.Objects;
import java.util.Set;
import org.keycloak.models.AuthenticationExecutionModel;
import org.keycloak.models.RealmModel;

/** Any change to browser factors/requirements/config must also be reviewed in
 * the native flow. A native password-only copy cannot bypass newly added MFA.
 */
final class NativeFlowPolicy {
    private NativeFlowPolicy() {}
    static final Map<String, String> PASSWORD = Map.of(
        "auth-username-password-form", "ido-native-password", "auth-otp-form", "ido-native-otp");
    /** The SMS flow is the browser flow with the password step replaced by the gateway-verified phone; every
     * other factor (cookie/IdP alternatives, conditional OTP, new MFA) must stay exactly as in the browser flow. */
    static final Map<String, String> SMS = Map.of(
        "auth-username-password-form", NativeSmsFactory.ID, "auth-otp-form", "ido-native-otp");
    static boolean equivalent(RealmModel realm, String browser, String nativeFlow) {
        return equivalent(realm, browser, nativeFlow, PASSWORD);
    }
    static boolean equivalent(RealmModel realm, String browser, String nativeFlow, Map<String, String> presentation) {
        return browser != null && nativeFlow != null && !browser.equals(nativeFlow)
            && equivalent(realm, browser, nativeFlow, presentation, new HashSet<>(), 0);
    }
    private static boolean equivalent(RealmModel realm, String browser, String nativeFlow, Map<String, String> presentation, Set<String> visited, int depth) {
        if (depth > 12 || !visited.add(browser + ":" + nativeFlow)) return false;
        var leftFlow = realm.getAuthenticationFlowById(browser);
        var rightFlow = realm.getAuthenticationFlowById(nativeFlow);
        if (leftFlow == null || rightFlow == null || !Objects.equals(leftFlow.getProviderId(), rightFlow.getProviderId())) return false;
        List<AuthenticationExecutionModel> left = realm.getAuthenticationExecutionsStream(browser).toList();
        List<AuthenticationExecutionModel> right = realm.getAuthenticationExecutionsStream(nativeFlow).toList();
        if (left.isEmpty() || left.size() != right.size()) return false;
        for (int index = 0; index < left.size(); index++) {
            var a = left.get(index); var b = right.get(index);
            if (config(realm, a) == null || config(realm, b) == null) return false;
            if (a.getRequirement() != b.getRequirement() || a.isAuthenticatorFlow() != b.isAuthenticatorFlow()
                || a.getPriority() != b.getPriority() || !Objects.equals(config(realm, a), config(realm, b))) return false;
            if (a.isAuthenticatorFlow()) {
                if (!equivalent(realm, a.getFlowId(), b.getFlowId(), presentation, visited, depth + 1)) return false;
            } else if (!Objects.equals(presentation.getOrDefault(a.getAuthenticator(), a.getAuthenticator()), b.getAuthenticator())) return false;
        }
        return true;
    }
    private static Map<String, String> config(RealmModel realm, AuthenticationExecutionModel execution) {
        if (execution.getAuthenticatorConfig() == null) return Map.of();
        var config = realm.getAuthenticatorConfigById(execution.getAuthenticatorConfig());
        return config == null ? null : config.getConfig();
    }
}
