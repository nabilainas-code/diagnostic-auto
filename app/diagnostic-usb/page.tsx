import Link from "next/link";
import type { Metadata } from "next";
import Header from "@/components/Header";
import ConnexionObd from "@/components/ConnexionObd";

export const metadata: Metadata = {
  title: "Diagnostic USB : lire les codes défaut de sa voiture | Panne Résolue",
  description:
    "Branchez un adaptateur OBD2 USB (ELM327) sur votre ordinateur : lisez le VIN, les codes défaut, l'arrêt sur image, l'état des tests anti-pollution avant le contrôle technique et plus de 30 données moteur en direct.",
};

export default function DiagnosticUsbPage() {
  return (
    <>
      <Header />
      <div className="max-w-4xl mx-auto px-6 pt-8 pb-16">
        <div className="font-mono text-xs text-muted mb-5">
          <Link href="/" className="hover:text-text">Accueil</Link> /{" "}
          <span className="text-amber">Diagnostic USB</span>
        </div>

        <h1 className="font-display font-semibold text-2xl sm:text-[1.7rem]">
          Connecter sa voiture en USB
        </h1>
        <p className="text-muted text-sm mt-2.5 max-w-2xl leading-relaxed">
          Avec un adaptateur OBD2 USB (type ELM327, 15 à 30 €), lisez directement depuis ce site le
          numéro VIN, les codes défaut (y compris permanents) et leur arrêt sur image, vérifiez si la voiture est prête pour le contrôle technique, suivez plus de 30 données moteur en courbes et enregistrez un trajet. L&apos;outil vous indique ensuite
          ce qui peut être mis à jour, et comment.
        </p>

        <ol className="grid sm:grid-cols-3 gap-3 mt-6 text-sm">
          {[
            ["1", "Branchez l'adaptateur", "Sur la prise OBD (sous le tableau de bord, côté conducteur, parfois derrière un cache), puis en USB sur l'ordinateur."],
            ["2", "Mettez le contact", "Ou démarrez le moteur pour les données en direct. Restez à l'arrêt."],
            ["3", "Cliquez sur « Se connecter »", "Choisissez le port de l'adaptateur (souvent « USB Serial » ou « CH340 ») dans la fenêtre du navigateur."],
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
            Fonctionne avec Chrome, Edge ou Opera sur ordinateur. Les adaptateurs Bluetooth se
            connectent aussi s&apos;ils apparaissent comme port série sur l&apos;ordinateur.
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
