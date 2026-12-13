// Liaisons possibles avec l'adaptateur OBD2 : port série (USB, ou Bluetooth
// classique appairé sur l'ordinateur) et Bluetooth basse consommation (BLE,
// utilisable depuis Chrome sur Android). Chaque liaison transporte le même
// texte ELM327 : le reste de l'outil ne sait pas laquelle est utilisée.

export interface Liaison {
  nom: string;
  ecrire(texte: string): Promise<void>;
  fermer(): Promise<void>;
}

export interface Rappels {
  recevoir(texte: string): void;
  perdue(): void;
}

// --- Types minimaux (absents des types DOM de TypeScript) -------------------

interface PortSerie {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}
interface ApiSerie {
  requestPort(): Promise<PortSerie>;
}

interface Caracteristique extends EventTarget {
  uuid: string;
  value?: DataView;
  properties: { notify: boolean; indicate: boolean; write: boolean; writeWithoutResponse: boolean };
  startNotifications(): Promise<Caracteristique>;
  stopNotifications(): Promise<Caracteristique>;
  writeValue(data: BufferSource): Promise<void>;
  writeValueWithoutResponse?(data: BufferSource): Promise<void>;
}
interface ServiceGatt {
  uuid: string;
  getCharacteristics(): Promise<Caracteristique[]>;
}
interface ServeurGatt {
  connected: boolean;
  connect(): Promise<ServeurGatt>;
  disconnect(): void;
  getPrimaryServices(): Promise<ServiceGatt[]>;
}
interface AppareilBle extends EventTarget {
  name?: string;
  gatt?: ServeurGatt;
}
interface ApiBluetooth {
  getAvailability?(): Promise<boolean>;
  requestDevice(options: { acceptAllDevices: boolean; optionalServices: (string | number)[] }): Promise<AppareilBle>;
}

export function serieDisponible(): boolean {
  return typeof navigator !== "undefined" && "serial" in navigator;
}

export function bluetoothDisponible(): boolean {
  return typeof navigator !== "undefined" && "bluetooth" in navigator;
}

// --- Port série --------------------------------------------------------------

export async function ouvrirSerie(vitesse: number, rappels: Rappels): Promise<Liaison> {
  const api = (navigator as Navigator & { serial?: ApiSerie }).serial;
  if (!api) throw new Error("Connexion USB non disponible dans ce navigateur.");
  const port = await api.requestPort();
  await port.open({ baudRate: vitesse });

  let lecteur: ReadableStreamDefaultReader<Uint8Array> | null = null;
  let fermeture = false;
  void (async () => {
    if (!port.readable) return;
    lecteur = port.readable.getReader();
    const decodeur = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await lecteur.read();
        if (done) break;
        rappels.recevoir(decodeur.decode(value, { stream: true }));
      }
    } catch {
      // Adaptateur débranché.
    } finally {
      lecteur.releaseLock();
      if (!fermeture) rappels.perdue();
    }
  })();

  return {
    nom: "USB / série",
    async ecrire(texte) {
      const ecrivain = port.writable?.getWriter();
      if (!ecrivain) throw new Error("Port non ouvert");
      try {
        await ecrivain.write(new TextEncoder().encode(texte));
      } finally {
        ecrivain.releaseLock();
      }
    },
    async fermer() {
      fermeture = true;
      try {
        await lecteur?.cancel();
      } catch {}
      try {
        await port.close();
      } catch {}
    },
  };
}

// --- Bluetooth basse consommation ------------------------------------------

// Services des adaptateurs ELM327 BLE les plus répandus. Le navigateur
// n'autorise l'accès qu'aux services déclarés ici.
const SERVICES_CONNUS: (string | number)[] = [
  0xfff0, // Vgate iCar Pro BLE et nombreux clones : FFF1 (réception) / FFF2 (envoi)
  0xffe0, // Modules type HM-10 : FFE1 dans les deux sens
  0x18f0, // Veepeak, Konnwei… : 2AF0 (réception) / 2AF1 (envoi)
  "e7810a71-73ae-499d-8c15-faa9aef0c3f2", // OBDLink CX, vLinker
  "0000fff0-0000-1000-8000-00805f9b34fb",
];

const TAILLE_PAQUET = 20; // charge utile garantie d'une écriture BLE

export async function ouvrirBluetooth(rappels: Rappels): Promise<Liaison> {
  const api = (navigator as Navigator & { bluetooth?: ApiBluetooth }).bluetooth;
  if (!api) throw new Error("Bluetooth non disponible dans ce navigateur.");
  if (api.getAvailability && !(await api.getAvailability())) {
    throw new Error("Le Bluetooth est désactivé ou absent sur cet appareil. Activez-le puis réessayez.");
  }

  // Beaucoup d'adaptateurs n'annoncent pas leur service : on liste tous les
  // appareils, l'utilisateur choisit le sien (souvent « OBDII », « IOS-Vlink »…).
  const appareil = await api.requestDevice({ acceptAllDevices: true, optionalServices: SERVICES_CONNUS });
  if (!appareil.gatt) throw new Error("Cet appareil ne propose pas de connexion Bluetooth basse consommation.");

  let fermeture = false;
  appareil.addEventListener("gattserverdisconnected", () => {
    if (!fermeture) rappels.perdue();
  });

  const serveur = await appareil.gatt.connect();
  const { reception, envoi } = await trouverCanaux(serveur);

  const decodeur = new TextDecoder();
  const surDonnees = (e: Event) => {
    const v = (e.target as Caracteristique).value;
    if (v) rappels.recevoir(decodeur.decode(new Uint8Array(v.buffer, v.byteOffset, v.byteLength), { stream: true }));
  };
  reception.addEventListener("characteristicvaluechanged", surDonnees);
  await reception.startNotifications();

  const sansReponse = envoi.properties.writeWithoutResponse && !!envoi.writeValueWithoutResponse;

  return {
    nom: `Bluetooth${appareil.name ? ` (${appareil.name})` : ""}`,
    async ecrire(texte) {
      const octets = new TextEncoder().encode(texte);
      for (let i = 0; i < octets.length; i += TAILLE_PAQUET) {
        const paquet = octets.slice(i, i + TAILLE_PAQUET);
        if (sansReponse) await envoi.writeValueWithoutResponse!(paquet);
        else await envoi.writeValue(paquet);
      }
    },
    async fermer() {
      fermeture = true;
      reception.removeEventListener("characteristicvaluechanged", surDonnees);
      try {
        await reception.stopNotifications();
      } catch {}
      if (serveur.connected) serveur.disconnect();
    },
  };
}

// Choisit la caractéristique qui reçoit (notification) et celle qui envoie
// (écriture), de préférence dans un même service connu.
async function trouverCanaux(serveur: ServeurGatt) {
  let services: ServiceGatt[] = [];
  try {
    services = await serveur.getPrimaryServices();
  } catch {
    // Aucun des services connus : traité ci-dessous.
  }
  for (const service of services) {
    let caracs: Caracteristique[];
    try {
      caracs = await service.getCharacteristics();
    } catch {
      continue;
    }
    const reception = caracs.find((c) => c.properties.notify || c.properties.indicate);
    const envoi =
      caracs.find((c) => c !== reception && (c.properties.write || c.properties.writeWithoutResponse)) ??
      caracs.find((c) => c.properties.write || c.properties.writeWithoutResponse);
    if (reception && envoi) return { reception, envoi };
  }
  serveur.disconnect();
  throw new Error(
    "Cet appareil n'est pas reconnu comme adaptateur OBD2 Bluetooth basse consommation. " +
      "Les adaptateurs Bluetooth « classiques » ne fonctionnent qu'appairés sur un ordinateur, via le bouton USB.",
  );
}
