import tseslint from 'typescript-eslint';
export default [
  { ignores: ['dist/**','.next/**','next-env.d.ts','node_modules/**'] },
  { files: ['**/*.ts','**/*.tsx'], languageOptions: {parser:tseslint.parser},
    plugins: {'@typescript-eslint':tseslint.plugin},
    rules: {
      'no-debugger':'error','no-duplicate-imports':'error','no-unreachable':'error',
      '@typescript-eslint/no-explicit-any':'error',
      '@typescript-eslint/no-unused-vars':['error',{argsIgnorePattern:'^_',varsIgnorePattern:'^_',caughtErrorsIgnorePattern:'^_'}]
    }
  }
];
