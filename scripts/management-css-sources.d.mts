export declare const MANAGEMENT_ENTRY: string;
export declare const MANAGEMENT_TAILWIND: string;
export declare function managementSourceFiles(root: string): Promise<string[]>;
export declare function renderManagementTailwind(files: readonly string[]): string;
export declare function checkManagementCssSources(root: string): Promise<true>;
