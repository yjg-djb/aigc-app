export type NativeCapability = "auth" | "linking" | "media" | "payment" | "push" | "sharing";

export type CapabilityUnavailable = {
  status: "unavailable";
  capability: NativeCapability;
  reason: "registry-not-approved" | "configuration-missing" | "provider-unavailable";
};

export function unavailableCapability(
  capability: NativeCapability,
  reason: CapabilityUnavailable["reason"],
): CapabilityUnavailable {
  return { status: "unavailable", capability, reason };
}
