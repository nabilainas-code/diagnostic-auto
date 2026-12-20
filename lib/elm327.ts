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
// Formules de la norme SAE J1979 / ISO 15031-5 (A, B = octets de données).

export interface MesureDirecte {
  pid: string;
  libelle: string;
  unite: string;
  calcul: (o: number[]) => number;
  decimales?: number;
  // Affichée par défaut dans les données en direct.
  essentiel?: boolean;
}

const pct = ([a]: number[]) => (a * 100) / 255;
const temp = ([a]: number[]) => a - 40;
const mot = ([a, b]: number[]) => a * 256 + b;
const correction = ([a]: number[]) => ((a - 128) * 100) / 128;

export const MESURES: MesureDirecte[] = [
  { pid: "0C", libelle: "Régime moteur", unite: "tr/min", calcul: (o) => mot(o) / 4, essentiel: true },
  { pid: "0D", libelle: "Vitesse", unite: "km/h", calcul: ([a]) => a, essentiel: true },
  { pid: "05", libelle: "Température liquide de refroidissement", unite: "°C", calcul: temp, essentiel: true },
  { pid: "5C", libelle: "Température d'huile", unite: "°C", calcul: temp, essentiel: true },
  { pid: "0F", libelle: "Température air d'admission", unite: "°C", calcul: temp, essentiel: true },
  { pid: "04", libelle: "Charge moteur", unite: "%", calcul: pct, essentiel: true },
  { pid: "11", libelle: "Position papillon", unite: "%", calcul: pct, essentiel: true },
  { pid: "42", libelle: "Tension calculateur", unite: "V", calcul: (o) => mot(o) / 1000, decimales: 2, essentiel: true },
  { pid: "0B", libelle: "Pression collecteur d'admission", unite: "kPa", calcul: ([a]) => a },
  { pid: "10", libelle: "Débit d'air (débitmètre)", unite: "g/s", calcul: (o) => mot(o) / 100, decimales: 1 },
  { pid: "0E", libelle: "Avance à l'allumage", unite: "°", calcul: ([a]) => a / 2 - 64, decimales: 1 },
  { pid: "06", libelle: "Correction carburant court terme", unite: "%", calcul: correction, decimales: 1 },
  { pid: "07", libelle: "Correction carburant long terme", unite: "%", calcul: correction, decimales: 1 },
  { pid: "0A", libelle: "Pression carburant", unite: "kPa", calcul: ([a]) => a * 3 },
  { pid: "23", libelle: "Pression rampe carburant", unite: "bar", calcul: (o) => (mot(o) * 10) / 100, decimales: 0 },
  { pid: "14", libelle: "Sonde lambda amont (tension)", unite: "V", calcul: ([a]) => a / 200, decimales: 3 },
  { pid: "44", libelle: "Richesse commandée", unite: "λ", calcul: (o) => (mot(o) * 2) / 65536, decimales: 3 },
  { pid: "3C", libelle: "Température catalyseur", unite: "°C", calcul: (o) => mot(o) / 10 - 40 },
  { pid: "2C", libelle: "Vanne EGR commandée", unite: "%", calcul: pct },
  { pid: "49", libelle: "Pédale d'accélérateur", unite: "%", calcul: pct },
  { pid: "4C", libelle: "Papillon commandé", unite: "%", calcul: pct },
  { pid: "43", libelle: "Charge absolue", unite: "%", calcul: (o) => (mot(o) * 100) / 255 },
  { pid: "2F", libelle: "Niveau de carburant", unite: "%", calcul: pct },
  { pid: "5E", libelle: "Consommation instantanée", unite: "L/h", calcul: (o) => mot(o) / 20, decimales: 1 },
  { pid: "33", libelle: "Pression atmosphérique", unite: "kPa", calcul: ([a]) => a },
  { pid: "46", libelle: "Température extérieure", unite: "°C", calcul: temp },
  { pid: "1F", libelle: "Temps depuis le démarrage", unite: "s", calcul: mot },
  { pid: "21", libelle: "Distance avec voyant allumé", unite: "km", calcul: mot },
  { pid: "31", libelle: "Distance depuis effacement des codes", unite: "km", calcul: mot },
  { pid: "30", libelle: "Démarrages depuis effacement des codes", unite: "", calcul: ([a]) => a },
];

// Cherche dans la réponse les octets qui suivent [modeReponse, pid], en
// sautant "saut" octets (1 pour le numéro de trame du mode 02).
function donneesPid(brut: string, modeReponse: number, pid: number, saut = 0): number[] | null {
  for (const bloc of blocsOctets(brut)) {
    const i = bloc.findIndex((o, j) => o === modeReponse && bloc[j + 1] === pid);
    if (i !== -1 && bloc.length > i + 2 + saut) return bloc.slice(i + 2 + saut);
  }
  return null;
}

export function decoderMesure(brut: string, mesure: MesureDirecte): number | null {
  const o = donneesPid(brut, 0x41, parseInt(mesure.pid, 16));
  return o ? mesure.calcul(o) : null;
}

// --- PID supportés (0100, 0120, 0140…) -------------------------------------
// Réponse : 4 octets, 32 bits ; le bit de poids fort du premier octet
// correspond au PID base+1. Plusieurs calculateurs peuvent répondre.

export function decoderPidsSupportes(brut: string, base: number): number[] {
  const pids = new Set<number>();
  for (const bloc of blocsOctets(brut)) {
    const i = bloc.findIndex((o, j) => o === 0x41 && bloc[j + 1] === base);
    if (i === -1 || bloc.length < i + 6) continue;
    const masque = bloc.slice(i + 2, i + 6);
    for (let n = 0; n < 32; n++) {
      if (masque[n >> 3] & (0x80 >> (n & 7))) pids.add(base + n + 1);
    }
  }
  return [...pids].sort((a, b) => a - b);
}

// --- Moniteurs anti-pollution (PID 01) -------------------------------------

export interface Moniteur {
  nom: string;
  termine: boolean;
}

export interface EtatMoniteurs {
  voyant: boolean;
  nbCodes: number;
  diesel: boolean;
  moniteurs: Moniteur[];
}

const MONITEURS_ESSENCE = [
  "Catalyseur",
  "Catalyseur chauffé",
  "Système d'évaporation (EVAP)",
  "Air secondaire",
  "Climatisation",
  "Sondes lambda",
  "Chauffage des sondes lambda",
  "Vanne EGR / VVT",
];
const MONITEURS_DIESEL = [
  "Catalyseur NMHC",
  "Réduction des NOx (SCR / AdBlue)",
  "",
  "Pression de suralimentation",
  "",
  "Capteurs de gaz d'échappement",
  "Filtre à particules (FAP)",
  "Vanne EGR / VVT",
];
const MONITEURS_CONTINUS = ["Ratés d'allumage", "Système carburant", "Composants"];

export function decoderMoniteurs(brut: string): EtatMoniteurs | null {
  const o = donneesPid(brut, 0x41, 0x01);
  if (!o || o.length < 4) return null;
  const [a, b, c, d] = o;
  const diesel = (b & 0x08) !== 0;
  const moniteurs: Moniteur[] = [];
  MONITEURS_CONTINUS.forEach((nom, i) => {
    if (b & (1 << i)) moniteurs.push({ nom, termine: (b & (1 << (i + 4))) === 0 });
  });
  (diesel ? MONITEURS_DIESEL : MONITEURS_ESSENCE).forEach((nom, i) => {
    if (nom && c & (1 << i)) moniteurs.push({ nom, termine: (d & (1 << i)) === 0 });
  });
  return { voyant: (a & 0x80) !== 0, nbCodes: a & 0x7f, diesel, moniteurs };
}

// --- Arrêt sur image (mode 02, trame 00) -----------------------------------
// Valeurs figées par le calculateur au moment où le défaut est apparu.

export function decoderMesureFigee(brut: string, mesure: MesureDirecte): number | null {
  const o = donneesPid(brut, 0x42, parseInt(mesure.pid, 16), 1);
  return o ? mesure.calcul(o) : null;
}

export function decoderCodeFige(brut: string): string | null {
  const o = donneesPid(brut, 0x42, 0x02, 1);
  if (!o || o.length < 2 || (o[0] === 0 && o[1] === 0)) return null;
  return decoderDtc(o[0], o[1]);
}

// Les protocoles ELM327 6 à 9 sont du CAN (ISO 15765-4).
export function protocoleEstCan(reponseAtdpn: string): boolean {
  const m = reponseAtdpn.toUpperCase().match(/A?([0-9A-C])/);
  return m ? ["6", "7", "8", "9"].includes(m[1]) : true;
}
