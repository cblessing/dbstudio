import fs from 'node:fs';
import { build } from 'esbuild';

const OPTIONAL_NATIVE_EXTERNALS = [
  'vscode',
  'pg-native',
  'pg-cloudflare',
  'kerberos',
  '@mongodb-js/zstd',
  '@aws-sdk/credential-providers',
  'gcp-metadata',
  'snappy',
  'socks',
  'mongodb-client-encryption',
  'aws4',
  'cardinal',
  'oci-common',
  'oci-objectstorage',
  'oci-secrets',
  '@azure/keyvault-secrets',
  'cpu-features',
  './crypto/build/Release/sshcrypto.node',
];

const azureIdentityStubPlugin = {
  name: 'azure-identity-stub',
  setup(buildApi) {
    buildApi.onResolve({ filter: /^@azure\/identity$/ }, () => ({
      path: '@azure/identity',
      namespace: 'azure-identity-stub',
    }));
    buildApi.onLoad({ filter: /.*/, namespace: 'azure-identity-stub' }, () => ({
      contents: `
        class UnsupportedAzureCredential {
          constructor() {
            throw new Error('Azure Active Directory authentication is not bundled in Database Studio.');
          }
        }
        module.exports = {
          UsernamePasswordCredential: UnsupportedAzureCredential,
          ManagedIdentityCredential: UnsupportedAzureCredential,
          DefaultAzureCredential: UnsupportedAzureCredential,
          ClientSecretCredential: UnsupportedAzureCredential,
        };
      `,
      loader: 'js',
    }));
  },
};

async function main() {
  fs.rmSync('out', { recursive: true, force: true });
  fs.mkdirSync('out', { recursive: true });

  await build({
    entryPoints: ['src-extension/extension.ts'],
    bundle: true,
    platform: 'node',
    target: 'node20',
    format: 'cjs',
    outfile: 'out/extension.js',
    sourcemap: true,
    minify: false,
    external: OPTIONAL_NATIVE_EXTERNALS,
    plugins: [azureIdentityStubPlugin],
    logLevel: 'info',
  });

  fs.writeFileSync('out/package.json', JSON.stringify({ type: 'commonjs' }, null, 2));
}

main().catch((err) => {
  console.error(err);
  process.exit(1);
});
