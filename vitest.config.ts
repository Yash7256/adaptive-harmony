import { defineConfig } from 'vitest/config'

export default defineConfig({
  test: {
    // The random palette generation tests run accessibility checks that call
    // generatePalette twice per seed across up to 60 seeds; individual slow
    // tests carry their own timeouts via the third argument to `it()`.
    testTimeout: 90_000,
  },
})
