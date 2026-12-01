import { sentryReactRouter, type SentryReactRouterBuildOptions } from '@sentry/react-router/vite'
import { reactRouter } from '@react-router/dev/vite'
import tailwindcss from '@tailwindcss/vite'
import path from 'path'
import { execSync } from 'node:child_process'
import { defineConfig } from 'vitest/config'
import { loadEnv } from 'vite'

const BASE = 'pl-form-comparison'

// Same release everywhere: GitHub provides GITHUB_SHA in CI, local builds read git directly.
const SENTRY_RELEASE = process.env.GITHUB_SHA ?? execSync('git rev-parse HEAD').toString().trim()

export default defineConfig((config) => {
  // Vite doesn't load .env files into process.env when evaluating this config.
  const env = loadEnv(config.mode, process.cwd(), '')
  process.env.SENTRY_AUTH_TOKEN ||= env.SENTRY_AUTH_TOKEN

  const sentryConfig: SentryReactRouterBuildOptions = {
    org: 'imballinst',
    project: 'pl-form-comparison',
    authToken: process.env.SENTRY_AUTH_TOKEN,
    release: { name: SENTRY_RELEASE },
    sourcemaps: {
      filesToDeleteAfterUpload: ['build/client/**/*.js.map'],
    },
  }

  return {
    base: '/',
    build: {
      outDir: `build/${BASE}`,
      assetsDir: `${BASE}/assets`,
    },
    plugins: [!process.env.VITEST && reactRouter(), tailwindcss(), !process.env.VITEST && sentryReactRouter(sentryConfig, config)],
    resolve: {
      tsconfigPaths: true,
      alias: {
        '@': path.resolve(__dirname, './app'),
        // Correct React 19 entrypoint mapping for profiling
        'react-dom/client': 'react-dom/profiling',
      },
    },
    define: {
      'process.env.__BUILD_TIMESTAMP__': JSON.stringify(new Date().toISOString()),
    },
    test: {
      globals: true,
      environment: 'jsdom',
      setupFiles: ['vitest.setup.ts'],
    },
  }
})
