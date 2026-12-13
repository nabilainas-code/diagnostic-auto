"use client";

import Link from "next/link";
import { useCallback, useEffect, useRef, useState } from "react";
import {
  MESURES,
  constructeurDuVin,
  decoderCodesDefaut,
  decoderMesure,
  decoderVin,
  erreurElm,
  estGroupePsa,
  protocoleEstCan,
} from "@/lib/elm327";

// Types minimaux de l'API Web Serial (absente des types DOM de TypeScript).
interface PortSerie {
  open(options: { baudRate: number }): Promise<void>;
  close(): Promise<void>;
  readable: ReadableStream<Uint8Array> | null;
  writable: WritableStream<Uint8Array> | null;
}
interface ApiSerie {
  requestPort(): Promise<PortSerie>;
}
function apiSerie(): ApiSerie | null {
  if (typeof navigator === "undefined") return null;
  return (navigator as Navigator & { serial?: ApiSerie }).serial ?? null;
}

type Etat = "deconnecte" | "connexion" | "connecte" | "erreur";
type InfoCode = { titre: string; severite: string } | null;

interface LigneJournal {
  sens: "→" | "←" | "!";
  texte: string;
}

const VITESSES = [38400, 9600, 115200, 500000];

export default function ConnexionObd() {
  const [compatible, setCompatible] = useState<boolean | null>(null);
  const [etat, setEtat] = useState<Etat>("deconnecte");
  const [message, setMessage] = useState<string>("");
  const [vitesse, setVitesse] = useState(38400);
  const [adaptateur, setAdaptateur] = useState<string>("");
  const [protocole, setProtocole] = useState<string>("");
  const [tension, setTension] = useState<string>("");
  const [vin, setVin] = useState<string | null>(null);
  const [codes, setCodes] = useState<string[] | null>(null);
  const [codesEnAttente, setCodesEnAttente] = useState<string[] | null>(null);
  const [infos, setInfos] = useState<Record<string, InfoCode>>({});
  const [mesures, setMesures] = useState<Record<string, number | null>>({});
  const [direct, setDirect] = useState(false);
  const [occupe, setOccupe] = useState(false);
  const [journal, setJournal] = useState<LigneJournal[]>([]);
  const [copie, setCopie] = useState<string>("");

  const port = useRef<PortSerie | null>(null);
  const lecteur = useRef<ReadableStreamDefaultReader<Uint8Array> | null>(null);
  const tampon = useRef("");
  const attente = useRef<((texte: string) => void) | null>(null);
  const file = useRef<Promise<unknown>>(Promise.resolve());
  const can = useRef(true);
  const directActif = useRef(false);

  useEffect(() => {
    // Détection côté navigateur uniquement, après le rendu serveur.
    // eslint-disable-next-line react-hooks/set-state-in-effect
    setCompatible(apiSerie() !== null);
  }, []);

  const noter = useCallback((sens: LigneJournal["sens"], texte: string) => {
    setJournal((j) => [...j.slice(-199), { sens, texte }]);
  }, []);

  // Envoie une commande et attend l'invite ">" de l'adaptateur. Les
  // commandes passent une par une : l'ELM327 ne sait en traiter qu'une.
  const envoyer = useCallback(
    (commande: string, delaiMs = 6000): Promise<string> => {
      const tache = file.current.then(
        () =>
          new Promise<string>((resolve, reject) => {
            const ecrivain = port.current?.writable?.getWriter();
            if (!ecrivain) {
              reject(new Error("Port non ouvert"));
              return;
            }
            const minuterie = setTimeout(() => {
              attente.current = null;
              reject(new Error(`Pas de réponse à « ${commande} »`));
            }, delaiMs);
            attente.current = (texte) => {
              clearTimeout(minuterie);
              attente.current = null;
              resolve(texte);
            };
            tampon.current = "";
            noter("→", commande);
            ecrivain
              .write(new TextEncoder().encode(commande + "\r"))
              .finally(() => ecrivain.releaseLock());
          }),
      );
      file.current = tache.catch(() => undefined);
      return tache.then((texte) => {
        const propre = texte.replace(/>/g, "").replace(new RegExp(`^${commande}`, "i"), "").trim();
        noter("←", propre || "(vide)");
        return propre;
      });
    },
    [noter],
  );

  const boucleLecture = useCallback(async (p: PortSerie) => {
    if (!p.readable) return;
    const r = p.readable.getReader();
    lecteur.current = r;
    const decodeur = new TextDecoder();
    try {
      for (;;) {
        const { value, done } = await r.read();
        if (done) break;
        tampon.current += decodeur.decode(value, { stream: true });
        if (tampon.current.includes(">") && attente.current) {
          const texte = tampon.current;
          tampon.current = "";
          attente.current(texte);
        }
      }
    } catch {
      // Port débranché ou fermé : la déconnexion est gérée ailleurs.
    } finally {
      r.releaseLock();
    }
  }, []);

  const deconnecter = useCallback(async () => {
    directActif.current = false;
    setDirect(false);
    try {
      await lecteur.current?.cancel();
    } catch {}
    try {
      await port.current?.close();
    } catch {}
    port.current = null;
    lecteur.current = null;
    setEtat("deconnecte");
  }, []);

  useEffect(() => () => void deconnecter(), [deconnecter]);

  const recupererInfos = useCallback(async (liste: string[]) => {
    if (liste.length === 0) return;
    try {
      const res = await fetch(`/api/codes?c=${encodeURIComponent(liste.join(","))}`);
      if (res.ok) {
        const data = (await res.json()) as Record<string, InfoCode>;
        setInfos((i) => ({ ...i, ...data }));
      }
    } catch {}
  }, []);

  const lireCodes = useCallback(async () => {
    setOccupe(true);
    try {
      const r03 = await envoyer("03", 10000);
      const enregistres = erreurElm(r03)?.includes("NO DATA") ? [] : decoderCodesDefaut(r03, 0x43, can.current);
      const r07 = await envoyer("07", 10000);
      const enAttente = erreurElm(r07)?.includes("NO DATA") ? [] : decoderCodesDefaut(r07, 0x47, can.current);
      setCodes(enregistres);
      setCodesEnAttente(enAttente);
      await recupererInfos([...new Set([...enregistres, ...enAttente])]);
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setOccupe(false);
    }
  }, [envoyer, recupererInfos]);

  const connecter = useCallback(async () => {
    const serie = apiSerie();
    if (!serie) return;
    setMessage("");
    setEtat("connexion");
    try {
      const p = await serie.requestPort();
      await p.open({ baudRate: vitesse });
      port.current = p;
      void boucleLecture(p);

      const id = await envoyer("ATZ", 5000);
      setAdaptateur(id.split(/\s*\n\s*/).filter(Boolean).pop() ?? id);
      for (const c of ["ATE0", "ATL0", "ATS0", "ATH0", "ATSP0"]) await envoyer(c);
      setTension(await envoyer("ATRV").catch(() => ""));

      // Première demande : l'adaptateur cherche le protocole de la voiture.
      const essai = await envoyer("0100", 15000);
      const erreur = erreurElm(essai);
      if (erreur) throw new Error(erreur);
      const dpn = await envoyer("ATDPN");
      can.current = protocoleEstCan(dpn);
      setProtocole((await envoyer("ATDP")).replace(/^AUTO,\s*/i, ""));
      setEtat("connecte");

      setOccupe(true);
      const rVin = await envoyer("0902", 10000).catch(() => "");
      setVin(decoderVin(rVin));
      setOccupe(false);
      await lireCodes();
    } catch (e) {
      const err = e as Error;
      setOccupe(false);
      if (err.name === "NotFoundError") {
        setEtat("deconnecte");
        return;
      }
      setMessage(
        err.name === "NetworkError" || err.name === "InvalidStateError"
          ? "Le port est déjà utilisé par un autre logiciel, ou l'adaptateur a été débranché."
          : err.message,
      );
      noter("!", err.message);
      await deconnecter();
      setEtat("erreur");
    }
  }, [vitesse, boucleLecture, envoyer, deconnecter, lireCodes, noter]);

  const effacerCodes = useCallback(async () => {
    const ok = window.confirm(
      "Effacer les codes défaut ?\n\n" +
        "• Moteur à l'arrêt, contact mis.\n" +
        "• Les données de diagnostic (tests de pollution, figés) seront aussi remises à zéro : " +
        "la voiture peut échouer au contrôle technique pendant quelques trajets.\n" +
        "• Effacer ne répare rien : si la panne est toujours là, le code reviendra.",
    );
    if (!ok) return;
    setOccupe(true);
    try {
      await envoyer("04", 10000);
      await lireCodes();
    } catch (e) {
      setMessage((e as Error).message);
    } finally {
      setOccupe(false);
    }
  }, [envoyer, lireCodes]);

  const basculerDirect = useCallback(async () => {
    if (directActif.current) {
      directActif.current = false;
      setDirect(false);
      return;
    }
    directActif.current = true;
    setDirect(true);
    while (directActif.current && port.current) {
      for (const m of MESURES) {
        if (!directActif.current) break;
        try {
          const r = await envoyer("01" + m.pid, 4000);
          setMesures((s) => ({ ...s, [m.pid]: decoderMesure(r, m) }));
        } catch {
          setMesures((s) => ({ ...s, [m.pid]: null }));
        }
      }
      try {
        setTension(await envoyer("ATRV", 2000));
      } catch {}
    }
  }, [envoyer]);

  const copier = useCallback(async (texte: string, cle: string) => {
    try {
      await navigator.clipboard.writeText(texte);
      setCopie(cle);
      setTimeout(() => setCopie(""), 2000);
    } catch {}
  }, []);

  const rapport = () => {
    const ligneCode = (c: string) => `- ${c}${infos[c] ? ` : ${infos[c]!.titre}` : ""}`;
    const lignes = [
      "Rapport de diagnostic (Panne Résolue, adaptateur OBD2 USB)",
      `Date : ${new Date().toLocaleString("fr-FR")}`,
      `VIN : ${vin ?? "non lu"}${vin && constructeurDuVin(vin) ? ` (${constructeurDuVin(vin)})` : ""}`,
      `Protocole : ${protocole || "?"} · Tension : ${tension || "?"}`,
      "",
      `Codes enregistrés (${codes?.length ?? 0}) :`,
      ...(codes?.length ? codes.map(ligneCode) : ["- aucun"]),
      `Codes en attente (${codesEnAttente?.length ?? 0}) :`,
      ...(codesEnAttente?.length ? codesEnAttente.map(ligneCode) : ["- aucun"]),
    ];
    const valeurs = MESURES.filter((m) => mesures[m.pid] != null);
    if (valeurs.length) {
      lignes.push("", "Mesures :");
      for (const m of valeurs) lignes.push(`- ${m.libelle} : ${mesures[m.pid]!.toFixed(m.decimales ?? 0)} ${m.unite}`);
    }
    return lignes.join("\n");
  };

  if (compatible === null) return null;

  if (!compatible) {
    return (
      <div className="bg-surface border border-[#E5484D]/50 rounded-xl p-5 text-sm leading-relaxed">
        <div className="font-display font-semibold text-base mb-1.5">Navigateur non compatible</div>
        La connexion USB à la voiture passe par l&apos;API Web Serial, disponible uniquement sur{" "}
        <strong>Google Chrome, Microsoft Edge ou Opera, sur ordinateur</strong> (Windows, Mac, Linux,
        ChromeOS). Elle ne fonctionne pas sur Firefox, Safari, ni sur téléphone.
      </div>
    );
  }

  const connecte = etat === "connecte";
  const constructeur = vin ? constructeurDuVin(vin) : null;
  const psa = vin ? estGroupePsa(vin) : false;

  return (
    <div className="space-y-5">
      {/* Connexion */}
      <section className="bg-surface border border-line rounded-xl p-5">
        <div className="flex flex-wrap items-center gap-3">
          <span
            className={`w-2.5 h-2.5 rounded-full ${
              connecte ? "bg-cyan" : etat === "connexion" ? "bg-amber animate-pulse" : "bg-muted"
            }`}
          />
          <span className="font-display font-semibold">
            {connecte ? "Voiture connectée" : etat === "connexion" ? "Connexion en cours…" : "Non connecté"}
          </span>
          <div className="flex-1" />
          {!connecte && (
            <label className="text-xs text-muted flex items-center gap-2">
              Vitesse
              <select
                value={vitesse}
                onChange={(e) => setVitesse(Number(e.target.value))}
                disabled={etat === "connexion"}
                className="bg-surface-2 border border-line rounded-md px-2 py-1.5 text-text font-mono"
              >
                {VITESSES.map((v) => (
                  <option key={v} value={v}>
                    {v} bauds
                  </option>
                ))}
              </select>
            </label>
          )}
          {connecte ? (
            <button
              onClick={() => void deconnecter()}
              className="px-4 py-2 rounded-lg border border-line text-sm hover:border-amber"
            >
              Déconnecter
            </button>
          ) : (
            <button
              onClick={() => void connecter()}
              disabled={etat === "connexion"}
              className="px-5 py-2.5 rounded-lg bg-amber text-bg font-semibold text-sm hover:brightness-110 disabled:opacity-50"
            >
              Se connecter en USB
            </button>
          )}
        </div>
        {message && (
          <p className="mt-3 text-sm text-[#E5484D] leading-relaxed">
            {message}
            {etat === "erreur" && " Essayez une autre vitesse (38400 ou 9600 bauds pour la plupart des ELM327 USB)."}
          </p>
        )}
        {connecte && (
          <dl className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4 text-sm">
            <Info label="Adaptateur" valeur={adaptateur} />
            <Info label="Protocole" valeur={protocole} />
            <Info label="Batterie" valeur={tension} />
            <Info label="Constructeur" valeur={constructeur ?? (vin ? "Inconnu" : "—")} />
          </dl>
        )}
      </section>

      {connecte && (
        <>
          {/* VIN */}
          <section className="bg-surface border border-line rounded-xl p-5">
            <h2 className="font-display font-semibold text-lg">Identification</h2>
            {vin ? (
              <div className="flex flex-wrap items-center gap-3 mt-3">
                <span className="font-mono text-amber text-lg tracking-wider">{vin}</span>
                <button
                  onClick={() => void copier(vin, "vin")}
                  className="text-xs px-3 py-1.5 rounded-md border border-line hover:border-amber"
                >
                  {copie === "vin" ? "Copié ✓" : "Copier le VIN"}
                </button>
              </div>
            ) : (
              <p className="text-muted text-sm mt-2 leading-relaxed">
                Le calculateur moteur n&apos;a pas transmis le numéro VIN (fréquent sur les véhicules
                d&apos;avant 2016). Vous le trouverez sur la carte grise, case E.
              </p>
            )}
          </section>

          {/* Codes défaut */}
          <section className="bg-surface border border-line rounded-xl p-5">
            <div className="flex flex-wrap items-center gap-3">
              <h2 className="font-display font-semibold text-lg flex-1">Codes défaut</h2>
              <button
                onClick={() => void lireCodes()}
                disabled={occupe || direct}
                className="text-sm px-4 py-2 rounded-lg border border-line hover:border-amber disabled:opacity-50"
              >
                Relire
              </button>
              <button
                onClick={() => void effacerCodes()}
                disabled={occupe || direct || !codes?.length}
                className="text-sm px-4 py-2 rounded-lg border border-[#E5484D]/60 text-[#E5484D] hover:bg-[#E5484D]/10 disabled:opacity-40"
              >
                Effacer
              </button>
            </div>
            {occupe && codes === null ? (
              <p className="text-muted text-sm mt-3">Lecture en cours…</p>
            ) : (
              <>
                <ListeCodes titre="Enregistrés (voyant)" liste={codes} infos={infos} />
                <ListeCodes titre="En attente (pas encore confirmés)" liste={codesEnAttente} infos={infos} />
              </>
            )}
            <p className="text-muted text-xs mt-4 leading-relaxed">
              Un adaptateur ELM327 lit le calculateur moteur (normes OBD2). Les défauts des autres
              calculateurs (BSI, airbag, ABS, écran) demandent un outil constructeur comme DiagBox.
            </p>
          </section>

          {/* Données en direct */}
          <section className="bg-surface border border-line rounded-xl p-5">
            <div className="flex items-center gap-3">
              <h2 className="font-display font-semibold text-lg flex-1">Données en direct</h2>
              <button
                onClick={() => void basculerDirect()}
                disabled={occupe}
                className={`text-sm px-4 py-2 rounded-lg disabled:opacity-50 ${
                  direct ? "bg-cyan text-bg font-semibold" : "border border-line hover:border-cyan"
                }`}
              >
                {direct ? "Arrêter" : "Démarrer"}
              </button>
            </div>
            <div className="grid grid-cols-2 sm:grid-cols-4 gap-3 mt-4">
              {MESURES.map((m) => (
                <div key={m.pid} className="bg-surface-2 border border-line rounded-lg p-3">
                  <div className="text-muted text-xs leading-snug min-h-[2rem]">{m.libelle}</div>
                  <div className="font-mono text-xl mt-1">
                    {mesures[m.pid] == null ? "—" : mesures[m.pid]!.toFixed(m.decimales ?? 0)}
                    <span className="text-muted text-xs ml-1">{m.unite}</span>
                  </div>
                </div>
              ))}
            </div>
          </section>

          {/* Mises à jour */}
          <MisesAJour vin={vin} psa={psa} constructeur={constructeur} />

          {/* Rapport */}
          <section className="bg-surface border border-line rounded-xl p-5">
            <h2 className="font-display font-semibold text-lg">Rapport à partager</h2>
            <p className="text-muted text-sm mt-1.5 leading-relaxed">
              Copiez le rapport pour le donner à votre garagiste, ou collez-le dans une conversation
              avec un assistant (Claude, par exemple) pour qu&apos;il vous aide à l&apos;interpréter.
            </p>
            <pre className="bg-bg border border-line rounded-lg p-3 mt-3 text-xs font-mono whitespace-pre-wrap max-h-60 overflow-auto">
              {rapport()}
            </pre>
            <button
              onClick={() => void copier(rapport(), "rapport")}
              className="mt-3 text-sm px-4 py-2 rounded-lg bg-amber text-bg font-semibold hover:brightness-110"
            >
              {copie === "rapport" ? "Copié ✓" : "Copier le rapport"}
            </button>
          </section>
        </>
      )}

      {journal.length > 0 && (
        <details className="bg-surface border border-line rounded-xl p-5">
          <summary className="cursor-pointer text-sm text-muted">Journal des échanges avec l&apos;adaptateur</summary>
          <pre className="mt-3 text-xs font-mono max-h-72 overflow-auto whitespace-pre-wrap">
            {journal.map((l, i) => (
              <div key={i} className={l.sens === "→" ? "text-amber" : l.sens === "!" ? "text-[#E5484D]" : "text-muted"}>
                {l.sens} {l.texte}
              </div>
            ))}
          </pre>
        </details>
      )}
    </div>
  );
}

function Info({ label, valeur }: { label: string; valeur: string }) {
  return (
    <div className="bg-surface-2 border border-line rounded-lg px-3 py-2">
      <dt className="text-muted text-xs">{label}</dt>
      <dd className="font-mono text-sm mt-0.5 truncate" title={valeur}>
        {valeur || "—"}
      </dd>
    </div>
  );
}

const SEV: Record<string, string> = {
  faible: "text-cyan bg-cyan/10",
  moderee: "text-amber bg-amber/10",
  elevee: "text-[#E5484D] bg-[#E5484D]/10",
};

function ListeCodes({
  titre,
  liste,
  infos,
}: {
  titre: string;
  liste: string[] | null;
  infos: Record<string, InfoCode>;
}) {
  if (liste === null) return null;
  return (
    <div className="mt-4">
      <div className="font-mono text-xs text-muted tracking-wide mb-2">
        {titre.toUpperCase()} · {liste.length}
      </div>
      {liste.length === 0 ? (
        <p className="text-sm text-cyan">Aucun code ✓</p>
      ) : (
        <div className="border border-line rounded-lg overflow-hidden">
          {liste.map((c) => {
            const info = infos[c];
            const contenu = (
              <>
                <span
                  className={`font-mono font-semibold text-sm px-2.5 py-1.5 rounded-md min-w-[78px] text-center ${
                    info ? SEV[info.severite] ?? "text-amber bg-amber/10" : "text-muted bg-surface-2"
                  }`}
                >
                  {c}
                </span>
                <span className="text-sm flex-1">
                  {info ? info.titre : "Code absent de notre base pour l'instant"}
                </span>
                {info && <span className="text-muted text-xs">Voir la fiche →</span>}
              </>
            );
            return info ? (
              <Link
                key={c}
                href={`/codes/${c.toLowerCase()}`}
                target="_blank"
                className="flex items-center gap-4 px-4 py-3 border-b border-line last:border-b-0 hover:bg-surface-2"
              >
                {contenu}
              </Link>
            ) : (
              <div key={c} className="flex items-center gap-4 px-4 py-3 border-b border-line last:border-b-0">
                {contenu}
              </div>
            );
          })}
        </div>
      )}
    </div>
  );
}

function MisesAJour({ vin, psa, constructeur }: { vin: string | null; psa: boolean; constructeur: string | null }) {
  const marque = constructeur ?? "votre constructeur";
  const items: { statut: "oui" | "pro" | "non"; titre: string; texte: string }[] = [
    {
      statut: "oui",
      titre: "Cartographie GPS et logiciel de l'écran",
      texte: `À faire vous-même : sur le site officiel de ${marque}, rubrique « Mises à jour » ou « Cartographie », entrez votre VIN${
        vin ? " (bouton « Copier le VIN » ci-dessus)" : ""
      }, téléchargez la mise à jour sur une clé USB (FAT32), puis branchez-la dans la voiture, moteur tournant, sans couper le contact jusqu'à la fin.`,
    },
    {
      statut: "pro",
      titre: "Calculateurs (moteur, boîte, BSI, ABS…)",
      texte: psa
        ? "Seulement chez un concessionnaire ou un garage équipé de DiagBox (l'outil officiel Stellantis), qui sait si une mise à jour existe pour votre VIN et la télécharge chez le constructeur."
        : "Seulement chez un concessionnaire ou un garage équipé de l'outil officiel de la marque, qui sait si une mise à jour existe pour votre VIN.",
    },
    {
      statut: "non",
      titre: "Ajouter CarPlay / Android Auto ou des fonctions absentes",
      texte:
        "Pas par mise à jour quand le matériel ne le prévoit pas (cas de la plupart des écrans SMEG+ de 2015). Il faut un boîtier adaptateur ou un changement d'écran.",
    },
  ];
  const style = {
    oui: ["✓ Vous-même", "text-cyan bg-cyan/10"],
    pro: ["Garage", "text-amber bg-amber/10"],
    non: ["✗ Logiciel", "text-[#E5484D] bg-[#E5484D]/10"],
  } as const;

  return (
    <section className="bg-surface border border-line rounded-xl p-5">
      <h2 className="font-display font-semibold text-lg">Ce qui peut être mis à jour</h2>
      <div className="mt-3 space-y-3">
        {items.map((it) => (
          <div key={it.titre} className="flex gap-3 items-start">
            <span className={`text-xs font-mono px-2 py-1 rounded-md whitespace-nowrap ${style[it.statut][1]}`}>
              {style[it.statut][0]}
            </span>
            <div>
              <div className="font-semibold text-sm">{it.titre}</div>
              <div className="text-muted text-sm leading-relaxed mt-0.5">{it.texte}</div>
            </div>
          </div>
        ))}
      </div>
      <p className="text-xs text-muted mt-4 leading-relaxed border-t border-line pt-3">
        Pourquoi l&apos;outil ne flashe pas lui-même : un adaptateur ELM327 sert à lire, pas à
        reprogrammer. Une mise à jour de calculateur interrompue ou mal faite peut l&apos;endommager
        définitivement et immobiliser la voiture. Les fichiers officiels ne sont fournis qu&apos;aux outils
        agréés.
      </p>
    </section>
  );
}
