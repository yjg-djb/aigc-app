import type { AccountRole } from "./authSecurity";

export type ProfileIdentity = {
  displayName: string;
  email?: string;
  avatarUrl: string;
  isDemo: boolean;
  role: AccountRole;
};

export function selectProfileWorks<T extends { id: number }>({
  accountWorks,
  demoWorks,
  includeDemoSeed,
}: {
  accountWorks: T[];
  demoWorks: T[];
  includeDemoSeed: boolean;
}) {
  if (!includeDemoSeed) return accountWorks;

  return [
    ...accountWorks,
    ...demoWorks.filter(
      demoWork => !accountWorks.some(accountWork => accountWork.id === demoWork.id),
    ),
  ];
}
