/* Robô do Clipping dos projetos (BB Asset, marketing).
   Lê os projetos cadastrados no Firestore, busca cada um no Google Notícias (feed RSS público)
   e grava as notícias novas na coleção "clipping". Roda no GitHub Actions, 2 vezes por dia.
   Uso:  node clipping/robo.mjs --dias 3     (rotina)
         node clipping/robo.mjs --dias 190   (carga dos últimos 6 meses) */
import crypto from 'node:crypto';
import { pathToFileURL } from 'node:url';
import { XMLParser } from 'fast-xml-parser';

const DIA = 864e5;
const LIMITE_FEED = 95;          // o feed devolve no máximo ~100 itens por busca; perto disso, dividimos o período
const JANELA_MAX = 200;
/* Notícias da empresa como um todo (não é um projeto cadastrado). Nomes públicos da empresa, nada sigiloso. */
export const GERAL = { id: 'geral-bbasset', nome: 'BB Asset (notícias gerais)', termosClipping: ['"BB Asset"', '"BB Gestão de Recursos"'] };          // dias por busca; se o feed vier cheio, o período é dividido ao meio sozinho
const ORCAMENTO_MIN = 38;        // tempo máximo de uma rodada (o GitHub corta em 45 min); ao esgotar, para e retoma na próxima
const PAUSA_MS = 4000;           // espera entre buscas, para não sobrecarregar o Google

const semAcento = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/\s+/g, ' ').trim();
const brt = ms => new Date(ms - 3 * 3600e3).toISOString().slice(0, 10);   // data no horário de Brasília
const dormir = ms => new Promise(r => setTimeout(r, ms));

/* Chave de um nome de projeto para casar com a configuração: sem acento, minúsculas, só letras e números */
export const chave = t => String(t || '').normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, ' ').trim();

/* Nomes que são despesas ou rótulos internos, não eventos que existem na imprensa (almoço, brinde, kit...).
   Só palavras comuns aqui: o que é específico de cada projeto fica na configuração privada (Firestore), nunca neste arquivo público. */
const GENERICOS = [
  /^(almoco|jantar|cafe da manha|brinde|brindes|kit|gabarito|private|evento|demanda|honorarios|servicos|seguro|projeto executivo|conforme solicitado|repasse|mobilizacao|premio|connect|protagoniza|estande)\b/,
  /^encontro com\b/, /^encontro de economistas\b/, /^ccbb( [a-z]{2})?$/, /^copacabana palace$/, /\brole que rende\b/, /^\d+ (trilhoes|bilhoes|milhoes)\b/,
];
export const ehGenerico = nome => { const c = chave(nome); return c.length < 4 || GENERICOS.some(r => r.test(c)); };

/* Configuração privada (documento clipping_meta/config, campo "json"): { ignorar: [nomes], termos: { nome: [buscas] } }
   Fica no Firestore porque lista nomes de projetos e este repositório é público. */
export function lerConfig(texto) {
  let j = {};
  try { j = JSON.parse(String(texto || '{}')) || {}; } catch (e) { j = {}; }
  const ignorar = new Set((Array.isArray(j.ignorar) ? j.ignorar : []).map(chave));
  const termos = new Map(Object.entries(j.termos && typeof j.termos === 'object' ? j.termos : {}).map(([k, v]) => [chave(k), (Array.isArray(v) ? v : [v]).map(x => String(x || '').trim()).filter(x => x.length >= 4)]));
  const limpar = new Set((Array.isArray(j.limpar) ? j.limpar : []).map(chave));
  /* titulo: { nome: [trechos] } — para eventos barulhentos, só guarda a notícia se o título trouxer um dos trechos (sem acento, minúsculo) */
  const titulo = new Map(Object.entries(j.titulo && typeof j.titulo === 'object' ? j.titulo : {}).map(([k, v]) => [chave(k), (Array.isArray(v) ? v : [v]).map(x => semAcento(x)).filter(x => x.length >= 3)]));
  return { ignorar, termos, limpar, titulo };
}

/* Textos de busca de um projeto. Ordem: ignorado na configuração → nenhum; campo "termosClipping" do projeto; termos da configuração;
   nome genérico (almoço, brinde...) → nenhum; senão o nome, sem ano e sem parênteses.
   Um termo que já traz aspas é usado como veio (ex.: "Circuito RPPS" Recife); sem aspas, a busca põe o termo entre aspas. */
export function termosDoProjeto(p, cfg = { ignorar: new Set(), termos: new Map(), limpar: new Set(), titulo: new Map() }) {
  const k = chave(p.nome);
  if (cfg.ignorar.has(k)) return [];
  const extra = Array.isArray(p.termosClipping) ? p.termosClipping.map(x => String(x || '').trim()).filter(x => x.length >= 4) : [];
  if (extra.length) return [...new Set(extra)];
  const daConfig = cfg.termos.get(k);
  if (daConfig && daConfig.length) return [...new Set(daConfig)];
  if (ehGenerico(p.nome)) return [];
  const nome = String(p.nome || '').replace(/\([^)]*\)/g, ' ').replace(/\b20\d{2}\b/g, ' ').replace(/\s+/g, ' ').replace(/^[\s\-–—:]+|[\s\-–—:]+$/g, '').trim();
  return nome.length >= 4 ? [nome] : [];
}

/* Projetos que entram na busca: os do ano e os que terminaram dentro do período buscado */
export function projetosParaBuscar(docs, agoraMs, dias) {
  const hoje = brt(agoraMs), ano = +hoje.slice(0, 4), corte = brt(agoraMs - dias * DIA);
  return docs.filter(p => {
    if (!String(p.nome || '').trim()) return false;
    const fim = String((p.datas && p.datas.fim) || '');
    return Number(p.ano) === ano || (fim && fim >= corte);
  });
}

export function urlDoFeed(termo, de, ate) {
  const t = String(termo);
  const q = `${t.includes('"') ? t : '"' + t + '"'} after:${de} before:${ate}`;
  return 'https://news.google.com/rss/search?q=' + encodeURIComponent(q) + '&hl=pt-BR&gl=BR&ceid=BR:pt-419';
}

export function lerFeed(xml) {
  const parser = new XMLParser({ ignoreAttributes: false, attributeNamePrefix: '@_', textNodeName: '#text', processEntities: true });
  const j = parser.parse(xml);
  let it = j && j.rss && j.rss.channel && j.rss.channel.item;
  if (!it) return [];
  if (!Array.isArray(it)) it = [it];
  return it.map(x => {
    const src = x.source && typeof x.source === 'object' ? String(x.source['#text'] || '').trim() : String(x.source || '').trim();
    const srcUrl = x.source && typeof x.source === 'object' ? String(x.source['@_url'] || '') : '';
    let titulo = String(x.title || '').trim();
    if (src && titulo.endsWith(' - ' + src)) titulo = titulo.slice(0, -(src.length + 3)).trim();
    const ms = Date.parse(x.pubDate);
    return { titulo, veiculo: src, veiculoUrl: srcUrl, link: String(x.link || '').trim(), ms: isNaN(ms) ? null : ms };
  }).filter(x => x.titulo && /^https?:\/\//.test(x.link) && x.ms);
}

export function idDoItem(projetoId, titulo, veiculo) {
  return crypto.createHash('sha1').update(projetoId + '|' + semAcento(titulo) + '|' + semAcento(veiculo)).digest('hex').slice(0, 24);
}

async function baixar(url, fetchFn, pausa = PAUSA_MS, tentativas = 3) {
  let ultimo;
  for (let i = 0; i < tentativas; i++) {
    try {
      const r = await fetchFn(url, { headers: { 'User-Agent': 'Mozilla/5.0 (compatible; ClippingBBAsset/1.0)', 'Accept-Language': 'pt-BR' } });
      if (r.ok) return await r.text();
      ultimo = new Error('HTTP ' + r.status);
      if (![429, 500, 502, 503, 504].includes(r.status)) break;
    } catch (e) { ultimo = e; }
    await dormir(pausa * (i + 1) * 3);
  }
  throw ultimo;
}

/* Busca um termo entre duas datas (YYYY-MM-DD). Se o feed vier cheio, divide o período ao meio. */
export async function buscarTermo(termo, de, ate, ctx) {
  const xml = await baixar(urlDoFeed(termo, de, ate), ctx.fetchFn, ctx.pausa);
  ctx.buscas++;
  const itens = lerFeed(xml);
  const span = Math.round((Date.parse(ate) - Date.parse(de)) / DIA);
  if (itens.length >= LIMITE_FEED && span > 3) {
    const meio = brt(Date.parse(de) + Math.floor(span / 2) * DIA + 3 * 3600e3);
    await dormir(ctx.pausa);
    const a = await buscarTermo(termo, de, meio, ctx);
    await dormir(ctx.pausa);
    const b = await buscarTermo(termo, meio, ate, ctx);
    return a.concat(b);
  }
  if (itens.length >= LIMITE_FEED) ctx.truncadas.push(`${termo} ${de}..${ate}`);
  return itens;
}

export async function rodar({ db, fetchFn = fetch, agoraMs = Date.now(), dias = 3, pausa = PAUSA_MS, log = console.log, incluirGeral = true, orcamentoMs = ORCAMENTO_MIN * 60e3, relogio = () => Date.now() }) {
  dias = Math.max(1, Math.min(400, Math.floor(dias) || 3));
  const t0 = relogio();
  const snap = await db.collection('projetos').get();
  const cfgDoc = await db.collection('clipping_meta').doc('config').get();
  const cfg = lerConfig(cfgDoc.exists ? (cfgDoc.data() || {}).json : '');
  /* só entram os projetos que são eventos reais; dois projetos com a mesma busca contam uma vez só */
  const vistos = new Set();
  const projetos = projetosParaBuscar(snap.docs.map(d => Object.assign({ id: d.id }, d.data())), agoraMs, dias).filter(p => {
    const t = termosDoProjeto(p, cfg);
    if (!t.length) return false;
    const ch = t.map(chave).join('|');
    if (vistos.has(ch)) return false;
    vistos.add(ch);
    return true;
  });
  if (incluirGeral) projetos.push(GERAL);
  const ctx = { fetchFn, pausa, buscas: 0, truncadas: [] };
  const inicio = brt(agoraMs - dias * DIA), fimJanela = brt(agoraMs + DIA);
  const retro = dias > 7;
  const agoraISO = new Date(agoraMs).toISOString();

  /* carga retroativa em partes: guarda quais projetos já foram feitos, para a rodada seguinte continuar de onde parou */
  let feitos = new Set();
  if (retro) {
    const c = await db.collection('clipping_meta').doc('carga').get();
    const d = c.exists ? c.data() : null;
    if (d && d.dias === dias && !d.concluida && Date.parse(d.iniciadoEm) > agoraMs - 5 * DIA) feitos = new Set(d.feitos || []);
  }
  const iniciadoEm = retro && feitos.size ? ((await db.collection('clipping_meta').doc('carga').get()).data().iniciadoEm) : agoraISO;

  let erros = 0, termosTotal = 0, falhasSeguidas = 0, bloqueio = false, parcial = false, encontrados = 0, novosTotal = 0, feitosAgora = 0;

  async function gravar(achados) {
    const ids = [...achados.keys()];
    encontrados += ids.length;
    const existentes = new Set();
    for (let i = 0; i < ids.length; i += 300) {
      const refs = ids.slice(i, i + 300).map(id => db.collection('clipping').doc(id));
      const docs = await db.getAll(...refs);
      docs.forEach(d => { if (d.exists) existentes.add(d.id); });
    }
    const novos = ids.filter(id => !existentes.has(id));
    for (let i = 0; i < novos.length; i += 400) {
      const b = db.batch();
      novos.slice(i, i + 400).forEach(id => { const { id: _, ...resto } = achados.get(id); b.create(db.collection('clipping').doc(id), Object.assign(resto, { encontradoEm: agoraISO })); });
      await b.commit();
    }
    novosTotal += novos.length;
  }

  for (const p of projetos) {
    if (bloqueio) break;
    if (feitos.has(p.id)) continue;
    if (relogio() - t0 > orcamentoMs) { parcial = true; break; }
    const achados = new Map();
    let falhou = false;
    /* projetos marcados em "limpar" na configuração: apaga o que ficou de buscas antigas e busca de novo (só na carga completa) */
    if (retro && cfg.limpar.has(chave(p.nome))) {
      const velhas = await db.collection('clipping').where('projetoId', '==', p.id).get();
      for (let i = 0; i < velhas.docs.length; i += 400) {
        const lote = db.batch();
        velhas.docs.slice(i, i + 400).forEach(d => lote.delete(d.ref));
        await lote.commit();
      }
    }
    const exigeTitulo = cfg.titulo && cfg.titulo.get(chave(p.nome));
    for (const termo of termosDoProjeto(p, cfg)) {
      if (bloqueio) break;
      termosTotal++;
      let de = inicio;
      try {
        while (de < fimJanela) {
          let ate = brt(Date.parse(de) + JANELA_MAX * DIA + 3 * 3600e3);
          if (ate > fimJanela) ate = fimJanela;
          const lista = await buscarTermo(termo, de, ate, ctx);
          for (const it of lista) {
            const dia = brt(it.ms);
            if (dia < inicio) continue;
            if (exigeTitulo && exigeTitulo.length && !exigeTitulo.some(f => semAcento(it.titulo).includes(f))) continue;
            const id = idDoItem(p.id, it.titulo, it.veiculo);
            if (!achados.has(id)) achados.set(id, { id, projetoId: p.id, projetoNome: String(p.nome), termo, titulo: it.titulo, veiculo: it.veiculo, veiculoUrl: it.veiculoUrl, link: it.link, data: dia, publicadoEm: new Date(it.ms).toISOString() });
          }
          de = ate;
          falhasSeguidas = 0;
          await dormir(pausa + Math.floor(Math.random() * pausa / 2));
        }
      } catch (e) {
        falhou = true;
        erros++; falhasSeguidas++;
        /* o registro do GitHub é público: nunca escrever nomes de projetos nele */
        log(`Falha na busca do termo nº ${termosTotal}: ${e.message}`);
        if (falhasSeguidas >= 4) { bloqueio = true; log('O servidor de notícias recusou 4 buscas seguidas. Parando esta rodada.'); }
      }
    }
    await gravar(achados);   /* grava projeto a projeto: nada se perde se a rodada for interrompida */
    if (!falhou) { feitos.add(p.id); feitosAgora++; }
    if (retro && feitosAgora % 5 === 0) await db.collection('clipping_meta').doc('carga').set({ dias, iniciadoEm, feitos: [...feitos], concluida: false });
  }

  const pendentes = projetos.filter(p => !feitos.has(p.id)).length;
  if (retro) await db.collection('clipping_meta').doc('carga').set({ dias, iniciadoEm, feitos: [...feitos], concluida: pendentes === 0 && !bloqueio });

  const status = { ultimaRodada: agoraISO, modo: retro ? 'retroativa' : 'rotina', dias, projetos: projetos.length, monitorados: projetos.map(p => p.id), termos: termosTotal, buscas: ctx.buscas, erros, bloqueio, parcial, pendentes, encontrados, novos: novosTotal, periodoTruncado: ctx.truncadas.slice(0, 20) };
  await db.collection('clipping_meta').doc('status').set(status, { merge: true });
  /* Faxina: só numa carga completa (sem pendências nem falhas), apaga as notícias guardadas de projetos que não são mais monitorados
     (buscas antigas por nomes genéricos). Nunca roda na rotina de 3 dias, para não gastar leituras à toa. */
  let apagadas = 0;
  if (retro && pendentes === 0 && !bloqueio && !parcial && erros === 0 && projetos.length > 0) {
    const ativos = new Set(projetos.map(p => p.id));
    const todas = await db.collection('clipping').select('projetoId').get();
    const orfas = todas.docs.filter(d => !ativos.has(d.data().projetoId));
    for (let i = 0; i < orfas.length; i += 400) {
      const lote = db.batch();
      orfas.slice(i, i + 400).forEach(d => lote.delete(d.ref));
      await lote.commit();
      apagadas += Math.min(400, orfas.length - i);
    }
    await db.collection('clipping_meta').doc('status').set({ apagadas }, { merge: true });
  }
  log(`Projetos: ${projetos.length}. Feitos nesta rodada: ${feitosAgora}. Pendentes: ${pendentes}${parcial ? ' (tempo esgotado; rode de novo para continuar)' : ''}. Buscas: ${ctx.buscas}. Encontrados: ${encontrados}. Novos: ${novosTotal}. Falhas: ${erros}.${apagadas ? ` Notícias antigas apagadas: ${apagadas}.` : ''}`);
  return Object.assign({ projetosNomes: projetos.map(p => p.nome) }, status);
}

/* Diagnóstico: testa de dentro do GitHub quais fontes de notícias respondem. Usa só uma busca neutra (nenhum nome de projeto). */
export async function diagnostico(fetchFn = fetch, log = console.log) {
  const chrome = 'Mozilla/5.0 (Windows NT 10.0; Win64; x64) AppleWebKit/537.36 (KHTML, like Gecko) Chrome/124.0 Safari/537.36';
  const testes = [
    ['google rss simples', 'https://news.google.com/rss/search?q=%22Banco+do+Brasil%22&hl=pt-BR&gl=BR&ceid=BR:pt-419', null],
    ['google rss com datas', urlDoFeed('Banco do Brasil', '2026-12-01', '2026-12-18'), null],
    ['google rss, agente de navegador', 'https://news.google.com/rss/search?q=%22Banco+do+Brasil%22&hl=pt-BR&gl=BR&ceid=BR:pt-419', chrome],
    ['bing news rss', 'https://www.bing.com/news/search?q=%22Banco+do+Brasil%22&format=rss&setmkt=pt-BR', chrome],
    ['gdelt', 'https://api.gdeltproject.org/api/v2/doc/doc?query=%22Banco%20do%20Brasil%22%20sourcelang%3Aportuguese&mode=artlist&maxrecords=5&format=json', null],
  ];
  for (const [nome, url, ua] of testes) {
    try {
      const r = await fetchFn(url, { headers: { 'User-Agent': ua || 'Mozilla/5.0 (compatible; ClippingBBAsset/1.0)', 'Accept-Language': 'pt-BR' } });
      const t = await r.text();
      const itens = (t.match(/<item>/g) || []).length || (t.match(/"url"/g) || []).length;
      log(`${nome}: HTTP ${r.status}, ${t.length} bytes, ${itens} itens. Início: ${t.slice(0, 90).replace(/\s+/g, ' ')}`);
    } catch (e) { log(`${nome}: erro ${e.message}`); }
    await dormir(3000);
  }
}

/* execução direta (GitHub Actions) */
if (process.argv[1] && import.meta.url === pathToFileURL(process.argv[1]).href) {
  if (process.argv.includes('diagnostico')) { await diagnostico(); process.exit(0); }
  const i = process.argv.indexOf('--dias');
  const dias = i > 0 ? parseInt(process.argv[i + 1], 10) : 3;
  if (!Number.isInteger(dias) || dias < 1 || dias > 400) { console.error('Valor de --dias inválido (1 a 400).'); process.exit(2); }
  const chave = process.env.FIREBASE_CLIPPING_KEY;
  if (!chave) { console.error('Falta o segredo FIREBASE_CLIPPING_KEY.'); process.exit(2); }
  const { initializeApp, cert } = await import('firebase-admin/app');
  const { getFirestore } = await import('firebase-admin/firestore');
  initializeApp({ credential: cert(JSON.parse(chave)) });
  const r = await rodar({ db: getFirestore(), dias });
  if (r.erros > 0 && r.erros >= r.termos) { console.error('Todas as buscas falharam.'); process.exit(1); }
}
