export const THRONG_VIA_MISE_VERSION = '0.6.8';
export const THRONG_VIA_MISE_MISE_SPEC = `gitlab:mattbusel/throng@${THRONG_VIA_MISE_VERSION}`;

const SUPPORTED_TARGETS = new Set(['linux/x64', 'linux/arm64', 'win32/x64']);

export function throngViaMiseUnsupportedMessage(platform: string, arch: string): string | null {
  if (SUPPORTED_TARGETS.has(`${platform}/${arch}`)) return null;
  const target = platform === 'darwin' ? 'macOS' : `${platform}/${arch}`;
  return `[ask-throng] --via-mise has no Throng ${THRONG_VIA_MISE_VERSION} build for ${target}. Install Throng on PATH and omit --via-mise.`;
}
