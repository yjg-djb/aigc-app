package cn.ido.identity;

import java.net.URI;
import java.util.Map;
import java.util.stream.Stream;
import jakarta.ws.rs.core.Response;
import org.junit.jupiter.api.Test;
import org.keycloak.authentication.AuthenticationFlowContext;
import org.keycloak.models.AuthenticationExecutionModel;
import org.keycloak.models.AuthenticationFlowModel;
import org.keycloak.models.RealmModel;
import static org.junit.jupiter.api.Assertions.*;
import static org.mockito.Mockito.*;

class NativeBoundariesTest {
    @Test void nativeSetupLooksUpOnlyTheExactProductionOrCandidateRealm() {
        var mapper = new com.fasterxml.jackson.databind.ObjectMapper();
        var session = mock(org.keycloak.models.KeycloakSession.class);
        var realms = mock(org.keycloak.models.RealmProvider.class);
        when(session.realms()).thenReturn(realms);
        for (String name : java.util.List.of("ido-production", "ido-candidate-" + "a".repeat(32))) {
            assertThrows(IllegalStateException.class, () ->
                NativeRealmSetup.apply(session, mapper.createObjectNode().put("realm", name), mapper.createObjectNode()));
            verify(realms).getRealmByName(name);
        }
        for (String name : java.util.List.of("ido-production-test", "ido-platform", "master")) {
            assertThrows(IllegalStateException.class, () ->
                NativeRealmSetup.apply(session, mapper.createObjectNode().put("realm", name), mapper.createObjectNode()));
            verify(realms, never()).getRealmByName(name);
        }
    }

    private Response redirect(String value) {
        Response response = mock(Response.class);
        when(response.getStatus()).thenReturn(302);
        when(response.getLocation()).thenReturn(URI.create(value));
        return response;
    }
    @Test void ignoresRequiredActionAndForeignRedirects() {
        assertNull(NativeResource.codeResponse(redirect("https://identity.example/login-actions/required-action?execution=x"), "ido://auth", "state"));
        assertNull(NativeResource.codeResponse(redirect("evil://auth?code=x&state=state"), "ido://auth", "state"));
    }
    @Test void rejectsInvalidStateErrorsAndDuplicateCode() {
        for (String query : new String[]{"code=x&state=other", "code=x&state=state&error=access_denied", "code=x&code=y&state=state", "code=x&state=state#fragment"})
            assertNull(NativeResource.codeResponse(redirect("ido://auth?" + query), "ido://auth", "state"));
    }
    @Test void convertsOnlySuccessfulBoundCode() {
        Response response = NativeResource.codeResponse(redirect("ido://auth?code=synthetic-code&state=state"), "ido://auth", "state");
        assertEquals(200, response.getStatus());
        assertEquals(Map.of("authorization_code", "synthetic-code"), response.getEntity());
        assertEquals("no-store", response.getHeaderString("Cache-Control"));
    }
    @Test void nativeFormsDoNotExposeProviderMessages() {
        var context = NativeForms.wrap(mock(AuthenticationFlowContext.class), "password");
        var response = context.form().setError("synthetic-private-error").createLoginUsernamePassword();
        assertEquals(Map.of("error", "invalid_grant"), response.getEntity());
    }
    @Test void unsupportedFormsCannotBecomeSuccess() {
        var context = NativeForms.wrap(mock(AuthenticationFlowContext.class), "totp");
        var response = context.form().createErrorPage(Response.Status.BAD_REQUEST);
        assertEquals(Map.of("error", "redirect_to_web"), response.getEntity());
    }
    private AuthenticationExecutionModel execution(String id, AuthenticationExecutionModel.Requirement requirement) {
        var execution = new AuthenticationExecutionModel();
        execution.setAuthenticator(id); execution.setRequirement(requirement); execution.setPriority(10);
        return execution;
    }
    @Test void nativeFlowMustRetainBrowserRequirements() {
        RealmModel realm = mock(RealmModel.class);
        var flow = mock(AuthenticationFlowModel.class);
        when(flow.getProviderId()).thenReturn("basic-flow");
        when(realm.getAuthenticationFlowById(anyString())).thenReturn(flow);
        var original = execution("auth-username-password-form", AuthenticationExecutionModel.Requirement.REQUIRED);
        var replacement = execution("ido-native-password", AuthenticationExecutionModel.Requirement.REQUIRED);
        when(realm.getAuthenticationExecutionsStream("browser")).thenAnswer(call -> Stream.of(original));
        when(realm.getAuthenticationExecutionsStream("native")).thenAnswer(call -> Stream.of(replacement));
        assertTrue(NativeFlowPolicy.equivalent(realm, "browser", "native"));
        replacement.setRequirement(AuthenticationExecutionModel.Requirement.ALTERNATIVE);
        assertFalse(NativeFlowPolicy.equivalent(realm, "browser", "native"));
    }
    @Test void removingMfaFromNativeFlowFailsClosed() {
        RealmModel realm = mock(RealmModel.class);
        var flow = mock(AuthenticationFlowModel.class);
        when(flow.getProviderId()).thenReturn("basic-flow");
        when(realm.getAuthenticationFlowById(anyString())).thenReturn(flow);
        when(realm.getAuthenticationExecutionsStream("browser")).thenAnswer(call -> Stream.of(
            execution("auth-username-password-form", AuthenticationExecutionModel.Requirement.REQUIRED),
            execution("auth-otp-form", AuthenticationExecutionModel.Requirement.REQUIRED)));
        when(realm.getAuthenticationExecutionsStream("native")).thenAnswer(call -> Stream.of(execution("ido-native-password", AuthenticationExecutionModel.Requirement.REQUIRED)));
        assertFalse(NativeFlowPolicy.equivalent(realm, "browser", "native"));
    }
    @Test void smsFlowReplacesOnlyThePasswordStepAndKeepsMfa() {
        RealmModel realm = mock(RealmModel.class);
        var flow = mock(AuthenticationFlowModel.class);
        when(flow.getProviderId()).thenReturn("basic-flow");
        when(realm.getAuthenticationFlowById(anyString())).thenReturn(flow);
        when(realm.getAuthenticationExecutionsStream("browser")).thenAnswer(call -> Stream.of(
            execution("auth-username-password-form", AuthenticationExecutionModel.Requirement.REQUIRED),
            execution("auth-otp-form", AuthenticationExecutionModel.Requirement.REQUIRED)));
        when(realm.getAuthenticationExecutionsStream("sms")).thenAnswer(call -> Stream.of(
            execution("ido-native-sms", AuthenticationExecutionModel.Requirement.REQUIRED),
            execution("ido-native-otp", AuthenticationExecutionModel.Requirement.REQUIRED)));
        when(realm.getAuthenticationExecutionsStream("sms-without-mfa")).thenAnswer(call -> Stream.of(
            execution("ido-native-sms", AuthenticationExecutionModel.Requirement.REQUIRED)));
        assertTrue(NativeFlowPolicy.equivalent(realm, "browser", "sms", NativeFlowPolicy.SMS));
        assertFalse(NativeFlowPolicy.equivalent(realm, "browser", "sms", NativeFlowPolicy.PASSWORD));
        assertFalse(NativeFlowPolicy.equivalent(realm, "browser", "sms-without-mfa", NativeFlowPolicy.SMS));
    }
}
