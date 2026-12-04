import { defineConfig } from 'vitest/config'
import react from '@vitejs/plugin-react'
import path from 'path'

export default defineConfig({
  plugins: [react()],
  resolve: {
    alias: {
      '@': path.resolve(__dirname, './src'),
    },
  },
  test: {
    globals: true,
    environment: 'node',
    setupFiles: ['./src/test/setup.ts'],
    include: ['src/**/*.test.{ts,tsx}'],
    exclude: ['node_modules', '.next', 'coverage'],
    coverage: {
      provider: 'v8',
      reporter: ['text', 'html', 'json-summary'],
      include: [
        'src/lib/**/*.ts',
        'src/actions/**/*.ts',
        'src/app/api/**/*.ts',
        'src/app/avatars/**/*.ts',
        'src/app/logos/**/*.ts',
        'src/middleware.ts',
        'src/components/**/*.tsx',
      ],
      exclude: [
        'src/**/*.test.{ts,tsx}',
        'src/lib/db/seed.ts',
        'src/lib/db/schema.ts',
        'src/lib/db/index.ts',
      ],
    },
  },
})
