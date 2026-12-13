// Fonctions pures pour dialoguer avec un adaptateur OBD2 de type ELM327
// (USB, vu comme un port série). Aucune dépendance au navigateur ici :
// tout ce qui touche au port est dans components/ConnexionObd.tsx.

// Nettoie une réponse brute : retire l'invite ">", les échos, les lignes
// d'état ("SEARCHING...", "BUS INIT") et les espaces.
export function lignesUtiles(brut: string): string[] {
  return brut
    .replace(/>/g, "")
    .split(/[\r\n]+/)
    .map((l) => l.trim().toUpperCase())
    .filter((l) => l.length > 0)
    .filter((l) => !/^(SEARCHING|BUS INIT|STOPPED|OK$)/.test(l));
}

export function erreurElm(brut: string): string | null {
  const texte = brut.toUpperCase();
  const erreurs: [RegExp, string][] = [
    [/NO DATA/, "Le calculateur n'a pas répondu à cette demande (NO DATA)."],
    [/UNABLE TO CONNECT/, "Impossible de joindre la voiture. Contact mis ? Adaptateur bien enfoncé dans la prise OBD ?"],
    [/CAN ERROR/, "Erreur sur le bus CAN. Vérifiez le branchement de l'adaptateur."],
    [/BUS ERROR|BUS BUSY/, "Bus de communication occupé ou en erreur. Réessayez dans quelques secondes."],
    [/\?$/m, "Commande non comprise par l'adaptateur."],
  ];
  for (const [motif, message] of erreurs) if (motif.test(texte)) return message;
  return null;
}

// Assemble les octets d'une réponse, en gérant les trames multiples CAN
// ("014" puis "0:...", "1:...") et les réponses ligne à ligne (K-line).
// Renvoie un bloc d'octets par ligne de réponse logique.
export function blocsOctets(brut: string): number[][] {
  const lignes = lignesUtiles(brut).filter((l) => !erreurElm(l));
  const blocs: number[][] = [];
  let multi: number[] | null = null;

  for (const ligne of lignes) {
    const sansEspaces = ligne.replace(/\s+/g, "");
    // Longueur annoncée d'une trame multiple CAN : 3 caractères hexa seuls.
    if (/^[0-9A-F]{3}$/.test(sansEspaces)) {
      if (multi) blocs.push(multi);
      multi = [];
      continue;
    }
    const m = sansEspaces.match(/^([0-9A-F]):([0-9A-F]+)$/);
    if (m) {
      multi ??= [];
      multi.push(...hexVersOctets(m[2]));
      continue;
    }
    if (multi) {
      blocs.push(multi);
      multi = null;
    }
    if (/^[0-9A-F]+$/.test(sansEspaces)) blocs.push(hexVersOctets(sansEspaces));
  }
  if (multi) blocs.push(multi);
  return blocs;
}

export function hexVersOctets(hex: string): number[] {
  const octets: number[] = [];
  for (let i = 0; i + 1 < hex.length; i += 2) octets.push(parseInt(hex.slice(i, i + 2), 16));
  return octets;
}

// --- Codes défaut (modes 03 et 07) -----------------------------------------

const LETTRES = ["P", "C", "B", "U"];

export function decoderDtc(a: number, b: number): string {
  const lettre = LETTRES[a >> 6];
  const chiffre1 = (a >> 4) & 0x03;
  const reste = ((a & 0x0f) << 8) | b;
  return `${lettre}${chiffre1}${reste.toString(16).toUpperCase().padStart(3, "0")}`;
}

// protocoleCan : true pour les protocoles 6 à 9 (CAN), où un octet de
// comptage suit l'octet de mode. C'est le cas d'une 508 de 2015.
export function decoderCodesDefaut(brut: string, modeReponse: number, protocoleCan: boolean): string[] {
  const codes = new Set<string>();
  for (const bloc of blocsOctets(brut)) {
    const debut = bloc.indexOf(modeReponse);
    if (debut === -1) continue;
    const donnees = bloc.slice(debut + 1 + (protocoleCan ? 1 : 0));
    for (let i = 0; i + 1 < donnees.length; i += 2) {
      if (donnees[i] === 0 && donnees[i + 1] === 0) continue;
      codes.add(decoderDtc(donnees[i], donnees[i + 1]));
    }
  }
  return [...codes].sort();
}

// --- Numéro VIN (mode 09, PID 02) ------------------------------------------

const CARACTERES_VIN = /[A-HJ-NPR-Z0-9]/;

export function decoderVin(brut: string): string | null {
  let ascii = "";
  for (const bloc of blocsOctets(brut)) {
    const debut = bloc.findIndex((o, i) => o === 0x49 && bloc[i + 1] === 0x02);
    // Trame CAN : 49 02 01 puis 17 caractères. K-line : 49 02 NN puis 4 octets par ligne.
    const donnees = debut === -1 ? bloc : bloc.slice(debut + 3);
    for (const o of donnees) {
      const c = String.fromCharCode(o);
      if (CARACTERES_VIN.test(c)) ascii += c;
    }
  }
  return ascii.length >= 17 ? ascii.slice(-17) : null;
}

const CONSTRUCTEURS: Record<string, string> = {
  VF3: "Peugeot",
  VR3: "Peugeot",
  VF7: "Citroën",
  VR7: "Citroën",
  VR1: "DS",
  VXK: "Opel (Stellantis)",
  W0L: "Opel",
  VF1: "Renault",
  VNV: "Renault",
  UU1: "Dacia",
  VF6: "Renault Trucks",
  WVW: "Volkswagen",
  WAU: "Audi",
  WBA: "BMW",
  WDB: "Mercedes-Benz",
  WDD: "Mercedes-Benz",
  VSS: "Seat",
  TMB: "Škoda",
  ZFA: "Fiat",
  VF8: "Matra",
  SAL: "Land Rover",
  JTD: "Toyota",
  VNK: "Toyota (France)",
};

export function constructeurDuVin(vin: string): string | null {
  return CONSTRUCTEURS[vin.slice(0, 3).toUpperCase()] ?? null;
}

export function estGroupePsa(vin: string): boolean {
  return ["VF3", "VR3", "VF7", "VR7", "VR1", "VXK"].includes(vin.slice(0, 3).toUpperCase());
}

// --- Données en direct (mode 01) -------------------------------------------

export interface MesureDirecte {
  pid: string;
  libelle: string;
  unite: string;
  calcul: (o: number[]) => number;
  decimales?: number;
}

export const MESURES: MesureDirecte[] = [
  { pid: "0C", libelle: "Régime moteur", unite: "tr/min", calcul: ([a, b]) => (a * 256 + b) / 4 },
  { pid: "0D", libelle: "Vitesse", unite: "km/h", calcul: ([a]) => a },
  { pid: "05", libelle: "Température liquide de refroidissement", unite: "°C", calcul: ([a]) => a - 40 },
  { pid: "0F", libelle: "Température air d'admission", unite: "°C", calcul: ([a]) => a - 40 },
  { pid: "04", libelle: "Charge moteur", unite: "%", calcul: ([a]) => (a * 100) / 255 },
  { pid: "11", libelle: "Position papillon", unite: "%", calcul: ([a]) => (a * 100) / 255 },
  { pid: "42", libelle: "Tension calculateur", unite: "V", calcul: ([a, b]) => (a * 256 + b) / 1000, decimales: 2 },
];

export function decoderMesure(brut: string, mesure: MesureDirecte): number | null {
  const pid = parseInt(mesure.pid, 16);
  for (const bloc of blocsOctets(brut)) {
    const i = bloc.findIndex((o, j) => o === 0x41 && bloc[j + 1] === pid);
    if (i !== -1 && bloc.length > i + 2) return mesure.calcul(bloc.slice(i + 2));
  }
  return null;
}

// Les protocoles ELM327 6 à 9 sont du CAN (ISO 15765-4).
export function protocoleEstCan(reponseAtdpn: string): boolean {
  const m = reponseAtdpn.toUpperCase().match(/A?([0-9A-C])/);
  return m ? ["6", "7", "8", "9"].includes(m[1]) : true;
}
