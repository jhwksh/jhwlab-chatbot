import type { Msg } from "./llm";
import { buildMessages, evidenceText as evidence } from "../shared-prompts.mjs";

export type Chunk = { id: string; text: string; url: string; section: string; vector: number[]; image?: string };
export type Hit = { chunk: Chunk; score: number; method: "vector" | "bm25" };

export const evidenceText = (hits: Hit[]): string => evidence(hits);
export const buildPrompt = (question: string, hits: Hit[], weak: boolean): Msg[] => buildMessages(question, hits, weak) as Msg[];
