// @vitest-environment node
import { readFileSync } from 'node:fs';
import { resolve } from 'node:path';
import { describe, expect, it } from 'vitest';
import { checkManagementCssSources, managementSourceFiles, renderManagementTailwind } from '../../scripts/management-css-sources.mjs';

const root = resolve(__dirname, '../..');

describe('management Tailwind scan scope', () => {
  it('lists exactly the files the management entry reaches', async () => {
    await expect(checkManagementCssSources(root)).resolves.toBe(true);
  });

  it('covers the back-office pages and none of the consumer-only screens', async () => {
    const files = await managementSourceFiles(root);
    for (const name of ['src/management.tsx', 'src/app/features/management/ManagementEntry.tsx',
      'src/app/features/crowdfunding/StoreCrowdfundingPage.tsx', 'src/app/features/crowdfunding/PlatformCrowdfundingPages.tsx']) {
      expect(files).toContain(name);
    }
    expect(files).not.toContain('src/main.tsx');
    expect(files.every(name => name.startsWith('src/') && !name.includes('node_modules'))).toBe(true);
  });

  it('keeps the shared entry for the consumer web and the scoped one for the back office', () => {
    expect(readFileSync(resolve(root, 'src/management.tsx'), 'utf8')).toContain("import './styles/management.css';");
    expect(readFileSync(resolve(root, 'src/styles/management.css'), 'utf8')).toContain("@import './management-tailwind.css';");
    expect(readFileSync(resolve(root, 'src/styles/tailwind.css'), 'utf8')).toContain("@source '../**/*.{js,ts,jsx,tsx}';");
  });

  it('refuses a list that misses a reached file', async () => {
    const files = await managementSourceFiles(root);
    expect(renderManagementTailwind(files.slice(1))).not.toBe(renderManagementTailwind(files));
  });
});
