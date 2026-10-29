package cn.ido.identity;

import org.keycloak.Config;
import org.keycloak.models.KeycloakSession;
import org.keycloak.models.KeycloakSessionFactory;
import org.keycloak.services.resource.RealmResourceProvider;
import org.keycloak.services.resource.RealmResourceProviderFactory;

public final class NativeResourceFactory implements RealmResourceProviderFactory {
    @Override public String getId() { return "ido-native"; }
    @Override public RealmResourceProvider create(KeycloakSession session) {
        return new RealmResourceProvider() {
            @Override public Object getResource() { return new NativeResource(session); }
            @Override public void close() {}
        };
    }
    @Override public void init(Config.Scope config) {}
    /** After the database is migrated: reconcile the consumer realm from the mounted setup (NativeRealmSetup). */
    @Override public void postInit(KeycloakSessionFactory factory) {
        factory.register(event -> { if (event instanceof org.keycloak.models.utils.PostMigrationEvent) NativeRealmSetup.run(factory); });
    }
    @Override public void close() {}
}
