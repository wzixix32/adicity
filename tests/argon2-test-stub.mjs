// Test-only esbuild plugin. Replaces the Argon2id implementation with a cheap
// deterministic derivation so wallet tests can focus on vault format, AAD and
// password flows. Production builds never load this file.
export function argon2TestPlugin() {
  return {
    name: "argon2-test-stub",
    setup(build) {
      build.onResolve({ filter: /^@noble\/hashes\/argon2(?:\.js)?$/ }, () => ({ path: "argon2-test", namespace: "argon2-test" }));
      build.onLoad({ filter: /.*/, namespace: "argon2-test" }, () => ({
        contents: [
          "export async function argon2idAsync(password, salt, options) {",
          "  const material = await crypto.subtle.importKey('raw', password, 'PBKDF2', false, ['deriveBits']);",
          "  const bits = await crypto.subtle.deriveBits({ name: 'PBKDF2', salt, iterations: 1, hash: 'SHA-256' }, material, options.dkLen * 8);",
          "  return new Uint8Array(bits);",
          "}",
        ].join("\n"),
        loader: "js",
      }));
    },
  };
}
