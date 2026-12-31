import { defineConfig, loadEnv } from 'vite'
import path from 'path'
import tailwindcss from '@tailwindcss/vite'
import react from '@vitejs/plugin-react'
import { resolveRuntimeMode } from './src/app/runtime/runtimeModePolicy'
import { checkManagementCssSources } from './scripts/management-css-sources.mjs'

// The management build refuses a stale Tailwind scan list: a new back-office file would otherwise ship without its styles.
function managementCssSources() {
  return {
    name: 'management-css-sources',
    async buildStart() {
      await checkManagementCssSources(__dirname)
    },
  }
}

function figmaAssetResolver() {
  return {
    name: 'figma-asset-resolver',
    resolveId(id: string) {
      if (id.startsWith('figma:asset/')) {
        const filename = id.replace('figma:asset/', '')
        return path.resolve(__dirname, 'src/assets', filename)
      }
    },
  }
}

export default defineConfig(({ command, mode }) => {
  const managementBuild = process.env.MANAGEMENT_WEB_BUILD === '1'
  const fileEnv = managementBuild ? {} : loadEnv(mode, process.cwd(), '')
  const configuredRuntimeMode = process.env.VITE_APP_RUNTIME_MODE || fileEnv.VITE_APP_RUNTIME_MODE
  resolveRuntimeMode(configuredRuntimeMode, mode, command === 'build')

  return {
    ...(managementBuild ? { envDir: false as const, base: '/manage/', publicDir: false as const } : {}),
    server: {
      proxy: {
        '/api': 'http://127.0.0.1:8787',
      },
    },
    plugins: [
      ...(managementBuild && command === 'build' ? [managementCssSources()] : []),
      figmaAssetResolver(),
      // The React and Tailwind plugins are both required for Make, even if
      // Tailwind is not being actively used – do not remove them
      react(),
      tailwindcss(),
    ],
    resolve: {
      alias: {
        // Alias @ to the src directory
        '@': path.resolve(__dirname, './src'),
      },
    },
    build: {
      manifest: true,
      rollupOptions: {
        ...(managementBuild ? { input: path.resolve(__dirname, 'management.html') } : {}),
        output: {
          // Keep management-only pricing panels and collaboration code independently cacheable.
          ...(managementBuild ? { onlyExplicitManualChunks: true } : {}),
          manualChunks(id) {
            if (managementBuild) {
              const source = id.replaceAll('\\', '/')
              if (/\/features\/catalog\/(?:merchantCommerceRules|MerchantCommerceRulesFields)\.tsx?$/u.test(source)) return 'merchant-pricing'
              if (/\/features\/catalog\/(?:productReviewCommerce|ProductReviewCommerceSection)\.tsx?$/u.test(source)) return 'review-pricing'
              if (/\/features\/after-sales\/(?:AfterSalesQueueSection|AfterSalesOperationForm|operationsLabels|operationsCollabClient|operationsContract)\.tsx?$/u.test(source)) return 'after-sales-queue'
            }
            if (!id.includes('node_modules')) return undefined
            if (id.includes('lucide-react')) return 'icons'
            if (id.includes('react') || id.includes('scheduler')) return 'react-vendor'
            return 'vendor'
          },
        },
      },
    },

    // File types to support raw imports. Never add .css, .tsx, or .ts files to this.
    assetsInclude: ['**/*.svg', '**/*.csv'],
  }
})
