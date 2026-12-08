import crypto from "crypto";
import fs from "fs";
import path from "path";
import {
  deleteGlossaryEntryFromMongo,
  syncGlossaryEntryToMongo,
  syncTranslationMemoryToMongo,
} from "./db.ts";
import { DATA_ROOT, ensureDirectories } from "./storage.ts";
import type { GlossaryEntry, TranslationMemoryEntry } from "./types.ts";

const GLOSSARY_FILE = () => path.join(DATA_ROOT, "glossary.json");
const TM_FILE = () => path.join(DATA_ROOT, "translation_memory.json");

export function listGlossary(): GlossaryEntry[] {
  ensureDirectories();
  const file = GLOSSARY_FILE();
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(fs.readFileSync(file, "utf-8")) as GlossaryEntry[];
  } catch {
    return [];
  }
}

export function addGlossaryEntry(input: {
  source: string;
  target: string;
  sourceLang?: string;
  targetLang?: string;
  notes?: string;
}): GlossaryEntry {
  const list = listGlossary();
  const entry: GlossaryEntry = {
    id: crypto.randomUUID(),
    source: input.source.trim(),
    target: input.target.trim(),
    sourceLang: input.sourceLang?.trim() || "auto",
    targetLang: input.targetLang?.trim() || "all",
    notes: input.notes?.trim() || "",
    createdAt: new Date().toISOString(),
  };
  list.unshift(entry);
  fs.writeFileSync(GLOSSARY_FILE(), JSON.stringify(list, null, 2), "utf-8");
  void syncGlossaryEntryToMongo(entry);
  return entry;
}

export function deleteGlossaryEntry(id: string): boolean {
  const list = listGlossary();
  const next = list.filter((e) => e.id !== id);
  if (next.length === list.length) return false;
  fs.writeFileSync(GLOSSARY_FILE(), JSON.stringify(next, null, 2), "utf-8");
  void deleteGlossaryEntryFromMongo(id);
  return true;
}

export function listTranslationMemory(): TranslationMemoryEntry[] {
  ensureDirectories();
  const file = TM_FILE();
  if (!fs.existsSync(file)) return [];
  try {
    return JSON.parse(
      fs.readFileSync(file, "utf-8")
    ) as TranslationMemoryEntry[];
  } catch {
    return [];
  }
}

export function upsertTranslationMemory(
  entries: Array<{
    sourceText: string;
    translatedText: string;
    sourceLang: string;
    targetLang: string;
  }>
) {
  if (!entries.length) return;
  const list = listTranslationMemory();
  const byKey = new Map<string, TranslationMemoryEntry>();
  for (const item of list) {
    byKey.set(
      `${item.sourceText.trim().toLowerCase()}::${item.targetLang.toLowerCase()}`,
      item
    );
  }
  const now = new Date().toISOString();
  for (const e of entries) {
    const src = e.sourceText.trim();
    const tgt = e.translatedText.trim();
    if (!src || !tgt) continue;
    const key = `${src.toLowerCase()}::${e.targetLang.toLowerCase()}`;
    const existing = byKey.get(key);
    byKey.set(key, {
      id: existing?.id || crypto.randomUUID(),
      sourceText: src,
      translatedText: tgt,
      sourceLang: e.sourceLang || "auto",
      targetLang: e.targetLang,
      updatedAt: now,
    });
  }
  const merged = Array.from(byKey.values()).slice(0, 2000);
  fs.writeFileSync(TM_FILE(), JSON.stringify(merged, null, 2), "utf-8");
  void syncTranslationMemoryToMongo(merged);
}

export function buildGlossaryPromptSection(targetLanguage: string): string {
  const entries = listGlossary().filter(
    (g) =>
      !g.targetLang ||
      g.targetLang === "all" ||
      g.targetLang.toLowerCase() === targetLanguage.toLowerCase()
  );
  if (!entries.length) return "";
  const lines = entries
    .slice(0, 60)
    .map((g) => `- "${g.source}" => "${g.target}"${g.notes ? ` (${g.notes})` : ""}`)
    .join("\n");
  return `\nMANDATORY GLOSSARY TERMS (always use these exact translations):\n${lines}\n`;
}
