// esbuild bundles the stylesheets imported for their side effects; TypeScript 6+ checks that
// such imports resolve, and a .css file has no declarations of its own.
declare module '*.css' {}
