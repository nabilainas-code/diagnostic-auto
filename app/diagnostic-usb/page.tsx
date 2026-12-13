import Link from "next/link";
import type { Metadata } from "next";
import Header from "@/components/Header";
import ConnexionObd from "@/components/ConnexionObd";

export const metadata: Metadata = {
  title: "Diagnostic OBD2 en USB ou Bluetooth : lire les codes défaut | Panne Résolue",
  description:
    "Connectez un adaptateur OBD2 (ELM327) en USB ou en Bluetooth, depuis un ordinateur ou un téléphone Android : lisez le VIN, les codes défaut et les données moteur en direct, et voyez ce qui peut être mis à jour.",
};

export default function DiagnosticUsbPage() {
  return (
    <>
      <Header />
      <div className="max-w-4xl mx-auto px-6 pt-8 pb-16">
        <div className="font-mono text-xs text-muted mb-5">
          <Link href="/" className="hover:text-text">Accueil</Link> /{" "}
          <span className="text-amber">Diagnostic USB et Bluetooth</span>
        </div>

        <h1 className="font-display font-semibold text-2xl sm:text-[1.7rem]">
          Connecter sa voiture en USB ou en Bluetooth
        </h1>
        <p className="text-muted text-sm mt-2.5 max-w-2xl leading-relaxed">
          Avec un adaptateur OBD2 (type ELM327, 15 à 40 €), en USB sur ordinateur ou en Bluetooth
          depuis un téléphone Android, lisez directement depuis ce site le numéro VIN, les codes
          défaut et les données moteur en direct. L&apos;outil vous indique ensuite
          ce qui peut être mis à jour, et comment.
        </p>

        <ol className="grid sm:grid-cols-3 gap-3 mt-6 text-sm">
          {[
            ["1", "Branchez l'adaptateur", "Sur la prise OBD (sous le tableau de bord, côté conducteur, parfois derrière un cache). En USB, reliez-le à l'ordinateur ; en Bluetooth, activez le Bluetooth du téléphone."],
            ["2", "Mettez le contact", "Ou démarrez le moteur pour les données en direct. Restez à l'arrêt."],
            ["3", "Cliquez sur « Se connecter »", "Choisissez l'adaptateur dans la fenêtre du navigateur : « USB Serial » ou « CH340 » en USB, « OBDII », « IOS-Vlink » ou « Vgate » en Bluetooth."],
          ].map(([n, t, d]) => (
            <li key={n} className="bg-surface border border-line rounded-xl p-4">
              <div className="font-mono text-amber text-xs">ÉTAPE {n}</div>
              <div className="font-semibold mt-1">{t}</div>
              <div className="text-muted mt-1 leading-relaxed">{d}</div>
            </li>
          ))}
        </ol>

        <div className="mt-6">
          <ConnexionObd />
        </div>

        <div className="mt-8 text-xs text-muted leading-relaxed space-y-2 max-w-2xl">
          <p>
            <strong>USB :</strong> Chrome, Edge ou Opera sur ordinateur. Un adaptateur Bluetooth
            « classique » marche aussi par ce bouton, une fois appairé dans les réglages Bluetooth de
            l&apos;ordinateur (code 1234 ou 0000).
          </p>
          <p>
            <strong>Bluetooth :</strong> Chrome sur Android, ou Chrome et Edge sur ordinateur, avec un
            adaptateur Bluetooth basse consommation (« BLE », par exemple Vgate iCar Pro BLE, Veepeak
            BLE, OBDLink CX). Ne fonctionne pas sur iPhone. Les adaptateurs Bluetooth classiques à
            bas prix ne sont pas visibles depuis un téléphone.
          </p>
          <p>
            Rien n&apos;est envoyé à nos serveurs, sauf la liste des codes lus pour en afficher le titre.
            Le VIN reste dans votre navigateur.
          </p>
        </div>
      </div>
    </>
  );
}
