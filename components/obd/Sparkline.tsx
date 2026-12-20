// Petite courbe des dernières valeurs d'une mesure en direct.
export default function Sparkline({ valeurs }: { valeurs: number[] }) {
  if (valeurs.length < 2) return <div className="h-6 mt-2" />;
  const min = Math.min(...valeurs);
  const max = Math.max(...valeurs);
  const ecart = max - min || 1;
  const points = valeurs
    .map((v, i) => `${(i / (valeurs.length - 1)) * 100},${22 - ((v - min) / ecart) * 20}`)
    .join(" ");
  return (
    <svg viewBox="0 0 100 24" preserveAspectRatio="none" className="w-full h-6 mt-2" aria-hidden>
      <polyline
        points={points}
        fill="none"
        stroke="currentColor"
        strokeWidth="1.5"
        vectorEffect="non-scaling-stroke"
        className="text-cyan"
      />
    </svg>
  );
}
