import type { EtatMoniteurs } from "@/lib/elm327";

// Tests anti-pollution que le calculateur effectue en roulant. Ils
// repartent à zéro après un effacement des codes ou un débranchement de
// la batterie : un contrôle antipollution fait trop tôt peut échouer.
export default function CarteMoniteurs({ etat }: { etat: EtatMoniteurs }) {
  const restants = etat.moniteurs.filter((m) => !m.termine);
  const pret = !etat.voyant && restants.length === 0;

  return (
    <section className="bg-surface border border-line rounded-xl p-5">
      <div className="flex flex-wrap items-center gap-3">
        <h2 className="font-display font-semibold text-lg flex-1">Prêt pour le contrôle technique ?</h2>
        <span
          className={`text-xs font-mono px-2.5 py-1 rounded-md ${
            pret ? "text-cyan bg-cyan/10" : etat.voyant ? "text-[#E5484D] bg-[#E5484D]/10" : "text-amber bg-amber/10"
          }`}
        >
          {pret ? "✓ PRÊT" : etat.voyant ? "VOYANT ALLUMÉ" : "PAS ENCORE"}
        </span>
      </div>

      <p className="text-sm mt-2 leading-relaxed">
        Voyant moteur{" "}
        <strong className={etat.voyant ? "text-[#E5484D]" : "text-cyan"}>{etat.voyant ? "allumé" : "éteint"}</strong>
        {" · "}moteur {etat.diesel ? "diesel" : "essence"}
        {" · "}
        {etat.moniteurs.length - restants.length}/{etat.moniteurs.length} tests anti-pollution terminés
      </p>

      <ul className="grid sm:grid-cols-2 gap-x-4 gap-y-1.5 mt-3 text-sm">
        {etat.moniteurs.map((m) => (
          <li key={m.nom} className="flex items-center gap-2">
            <span className={m.termine ? "text-cyan" : "text-amber"}>{m.termine ? "✓" : "…"}</span>
            <span className={m.termine ? "" : "text-muted"}>{m.nom}</span>
          </li>
        ))}
      </ul>

      {!pret && (
        <p className="text-muted text-xs mt-4 leading-relaxed border-t border-line pt-3">
          {etat.voyant
            ? "Un voyant moteur allumé est un défaut majeur au contrôle technique : faites d'abord réparer la cause."
            : "Des tests ne sont pas terminés, souvent après un effacement des codes ou un changement de batterie. Roulez quelques jours normalement (ville, voie rapide, moteur bien chaud, quelques arrêts au ralenti) puis revérifiez avant le contrôle."}
        </p>
      )}
    </section>
  );
}
