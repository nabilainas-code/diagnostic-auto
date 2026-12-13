import { NextResponse } from "next/server";
import { getCodeByCode } from "@/data/codes";

// Renvoie le titre des codes défaut connus de la base, pour l'outil de
// diagnostic USB : la base complète est trop lourde pour le navigateur.
export async function GET(request: Request) {
  const liste = (new URL(request.url).searchParams.get("c") ?? "")
    .split(",")
    .map((c) => c.trim().toUpperCase())
    .filter((c) => /^[PCBU][0-9A-F]{4}$/.test(c))
    .slice(0, 50);

  const resultats: Record<string, { titre: string; severite: string } | null> = {};
  for (const code of liste) {
    const dtc = getCodeByCode(code);
    resultats[code] = dtc ? { titre: dtc.titre, severite: dtc.severite } : null;
  }
  return NextResponse.json(resultats);
}
