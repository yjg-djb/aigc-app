package cn.ido.identity;

import java.lang.reflect.InvocationTargetException;
import java.lang.reflect.Proxy;
import java.util.Map;
import jakarta.ws.rs.core.Response;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.forms.login.LoginFormsProvider;

/** Converts only the presentation boundary; credential checks stay in Keycloak. */
final class NativeForms {
    private NativeForms() {}
    static Response error(String error, int status) {
        return json(Map.of("error", error), status);
    }
    static Response json(Map<String, ?> body, int status) {
        return Response.status(status).type("application/json").header("Cache-Control", "no-store")
            .header("Pragma", "no-cache").entity(body).build();
    }
    static AuthenticationFlowContext wrap(AuthenticationFlowContext context, String challenge) {
        boolean[] invalid = {false};
        LoginFormsProvider form = (LoginFormsProvider) Proxy.newProxyInstance(LoginFormsProvider.class.getClassLoader(),
            new Class<?>[]{LoginFormsProvider.class}, (proxy, method, args) -> {
                String name = method.getName();
                if (name.equals("setError") || name.equals("addError") || name.equals("setErrors")) invalid[0] = true;
                if (method.getReturnType() == LoginFormsProvider.class) return proxy;
                if (method.getReturnType() == Response.class) {
                    if (!name.equals("createLoginUsernamePassword") && !name.equals("createLoginTotp"))
                        return error("redirect_to_web", 403);
                    if (invalid[0] && challenge.equals("password")) return error("invalid_grant", 400);
                    return json(Map.of("error", "insufficient_authorization", "challenge", challenge), 403);
                }
                if (name.equals("close")) return null;
                if (name.equals("toString")) return "NativeForms";
                throw new IllegalStateException("Unsupported native form operation");
            });
        return (AuthenticationFlowContext) Proxy.newProxyInstance(AuthenticationFlowContext.class.getClassLoader(),
            new Class<?>[]{AuthenticationFlowContext.class}, (proxy, method, args) -> {
                if (method.getName().equals("form")) return form;
                try { return method.invoke(context, args); }
                catch (InvocationTargetException error) { throw error.getCause(); }
            });
    }
}
