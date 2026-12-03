/**
 * Fires a pleasant pastel confetti burst to celebrate completing a focus session.
 * Dynamically imports canvas-confetti so it is excluded from the initial bundle.
 */
export function triggerCompletionConfetti(): void {
  void import('canvas-confetti')
    .then(({ default: confetti }) => {
      return confetti({
        particleCount: 70,
        spread: 60,
        origin: { y: 0.7 },
        colors: ['#6750A4', '#D0BCFF', '#7D5260', '#FFD8E4', '#486581', '#38B2AC'],
      });
    })
    .catch((err) => {
      console.warn('Confetti trigger failed:', err);
    });
}
