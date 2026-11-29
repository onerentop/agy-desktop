export interface PatchPbxprojOptions {
  mode?: "unsigned" | "manual" | "automatic";
  version?: string;
  buildNumber?: string;
  bundleId?: string;
  teamId?: string;
  signIdentity?: string;
  profileName?: string;
}

export function patchPbxprojForRelease(pbxproj: string, options: PatchPbxprojOptions): string;
