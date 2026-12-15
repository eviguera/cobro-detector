const moduleNameMapper = {
  '^@/(.*)$': '<rootDir>/src/$1',
  '^server-only$': '<rootDir>/src/test/mocks/server-only.js',
}

module.exports = {
  collectCoverageFrom: ['src/lib/**/*.ts'],
  coverageReporters: ['text', 'lcov'],
  projects: [
    {
      displayName: 'unit',
      preset: 'ts-jest',
      testEnvironment: 'node',
      roots: ['<rootDir>'],
      testMatch: ['<rootDir>/src/**/*.test.ts', '<rootDir>/src/**/*.spec.ts'],
      setupFiles: ['<rootDir>/jest.setup.ts'],
      moduleNameMapper,
    },
    {
      displayName: 'components',
      preset: 'ts-jest',
      testEnvironment: 'jsdom',
      roots: ['<rootDir>'],
      testMatch: ['<rootDir>/src/**/*.test.tsx', '<rootDir>/src/**/*.spec.tsx'],
      transform: { '^.+\\.tsx?$': ['ts-jest', { tsconfig: { jsx: 'react-jsx' } }] },
      setupFiles: ['<rootDir>/jest.setup.ts'],
      setupFilesAfterEnv: ['@testing-library/jest-dom'],
      moduleNameMapper,
    },
  ],
}
