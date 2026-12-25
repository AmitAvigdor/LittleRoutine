export function formatMedicineDateTime(timestamp: string, language: string): string {
  return new Date(timestamp).toLocaleString(language, {
    month: 'short',
    day: 'numeric',
    year: 'numeric',
    hour: 'numeric',
    minute: '2-digit',
    hour12: !language.startsWith('he'),
  });
}
