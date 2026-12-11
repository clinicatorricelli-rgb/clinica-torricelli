// Datas no padrão brasileiro (dd/mm/aaaa), iguais em qualquer celular.
// O campo de data nativo do navegador segue o idioma e a região do aparelho: em celulares
// configurados em inglês, ele mostrava mês/dia/ano no agendamento (relato de clientes em
// 11/12/2026). Os dias circulam como 'AAAA-MM-DD' (o formato que o banco usa) e só a tela
// mostra dd/mm/aaaa. Puro, testado em tests/date-br.test.mjs.
const WEEKDAYS = ['domingo', 'segunda-feira', 'terça-feira', 'quarta-feira', 'quinta-feira', 'sexta-feira', 'sábado'];
const ISO = /^\d{4}-\d{2}-\d{2}$/;

// Dia que existe no calendário (recusa 2026-02-31, 2026-13-01 etc.).
export function validIso(iso) {
 if (!ISO.test(String(iso ?? ''))) return false;
 const d = new Date(`${iso}T12:00:00Z`);
 return !Number.isNaN(d.getTime()) && d.toISOString().slice(0, 10) === iso;
}
// '2026-12-15' → '15/12/2026'
export const formatBR = iso => (validIso(iso) ? `${iso.slice(8, 10)}/${iso.slice(5, 7)}/${iso.slice(0, 4)}` : '');
// '2026-12-15' → 'terça-feira'
export const weekdayBR = iso => (validIso(iso) ? WEEKDAYS[new Date(`${iso}T12:00:00Z`).getUTCDay()] : '');
// '2026-12-15' → 'terça-feira, 15/12/2026'
export const longBR = iso => (validIso(iso) ? `${weekdayBR(iso)}, ${formatBR(iso)}` : '');
// '15/03/1990' → '1990-03-15'; null se estiver incompleta ou não existir (31/02/1990).
export function parseBR(text) {
 const m = /^(\d{2})\/(\d{2})\/(\d{4})$/.exec(String(text ?? '').trim());
 if (!m) return null;
 const iso = `${m[3]}-${m[2]}-${m[1]}`;
 return validIso(iso) ? iso : null;
}
// Enquanto a pessoa digita: só números, com as barras colocadas sozinhas ('15031990' → '15/03/1990').
export function maskBR(text) {
 const d = String(text ?? '').replace(/\D/g, '').slice(0, 8);
 if (d.length <= 2) return d;
 if (d.length <= 4) return `${d.slice(0, 2)}/${d.slice(2)}`;
 return `${d.slice(0, 2)}/${d.slice(2, 4)}/${d.slice(4)}`;
}
