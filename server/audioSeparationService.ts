import { spawn } from "child_process";
import fs from "fs";
import os from "os";
import path from "path";
import { checkCliBinary } from "./providerVault.ts";

export interface SeparationEngineStatus {
  demucs: boolean;
  uvr: boolean;
}

export async function getSeparationEngineStatus(): Promise<SeparationEngineStatus> {
  const demucs = await checkCliBinary("demucs");
  const uvr = await checkCliBinary("audio-separator");
  return { demucs, uvr };
}

/**
 * Runs real Demucs vocal/instrumental separation (`--two-stems=vocals`).
 * Saves Vocals_Stem.wav and Instrumental_Stem.wav into the project directory.
 */
export async function separateAudioWithDemucs(params: {
  inputAudioPath: string;
  projectDir: string;
  model?: string;
  device?: "cpu" | "cuda";
  onLog?: (line: string) => void;
}): Promise<{ vocalsFile: string; instrumentalFile: string }> {
  const available = await checkCliBinary("demucs");
  if (!available) {
    throw new Error(
      "Demucs is not installed in PATH. Install with `pip install demucs`."
    );
  }

  const tmpOut = fs.mkdtempSync(path.join(os.tmpdir(), "demucs_sep_"));
  const modelName = params.model || "htdemucs";
  const args = [
    "--two-stems=vocals",
    "-n",
    modelName,
    "-o",
    tmpOut,
  ];
  if (params.device === "cpu") {
    args.push("-d", "cpu");
  }
  args.push(params.inputAudioPath);

  try {
    await new Promise<void>((resolve, reject) => {
      const child = spawn("demucs", args, { windowsHide: true });
      let stderrBuf = "";
      child.stdout?.on("data", (d) => {
        const line = d.toString().trim();
        if (line && params.onLog) params.onLog(line);
      });
      child.stderr?.on("data", (d) => {
        const line = d.toString().trim();
        stderrBuf += line + "\n";
        if (line && params.onLog) params.onLog(line);
      });
      child.on("error", reject);
      child.on("close", (code) => {
        if (code === 0) resolve();
        else
          reject(
            new Error(
              `Demucs exited with code ${code}: ${stderrBuf.slice(-400)}`
            )
          );
      });
    });

    const trackName = path.basename(
      params.inputAudioPath,
      path.extname(params.inputAudioPath)
    );
    const stemDir = path.join(tmpOut, modelName, trackName);
    const vocalsSrc = path.join(stemDir, "vocals.wav");
    const noVocalsSrc = path.join(stemDir, "no_vocals.wav");

    if (!fs.existsSync(vocalsSrc) || !fs.existsSync(noVocalsSrc)) {
      throw new Error("Demucs completed but expected stem WAV files were not found.");
    }

    const vocalsFile = "Vocals_Stem.wav";
    const instrumentalFile = "Instrumental_Stem.wav";
    fs.copyFileSync(vocalsSrc, path.join(params.projectDir, vocalsFile));
    fs.copyFileSync(
      noVocalsSrc,
      path.join(params.projectDir, instrumentalFile)
    );

    return { vocalsFile, instrumentalFile };
  } finally {
    fs.rmSync(tmpOut, { recursive: true, force: true });
  }
}
