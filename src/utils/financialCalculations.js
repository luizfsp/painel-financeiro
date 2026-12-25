export const getSafeNumber = (value, fallback = 0) => {
  if (value === null || value === undefined || value === '') return fallback;
  const parsed = parseFloat(value);
  return Number.isFinite(parsed) ? parsed : fallback;
};

export const getRevenueMetrics = (item, fallbackCambio = 0) => {
  const faturamentoUSD = getSafeNumber(item?.faturamentoUSD, 0);
  const rawCambio = getSafeNumber(item?.cambio, 0);
  const cambio = rawCambio > 0 ? rawCambio : getSafeNumber(fallbackCambio, 0);

  let porcentagemViral;
  let parteViralUSD;

  if (item?.porcentagemViral !== undefined && item?.porcentagemViral !== null && item?.porcentagemViral !== '') {
    porcentagemViral = getSafeNumber(item.porcentagemViral, 100);
    parteViralUSD = faturamentoUSD * (porcentagemViral / 100);
  } else if (item?.parteViralUSD !== undefined && item?.parteViralUSD !== null && item?.parteViralUSD !== '' && faturamentoUSD > 0) {
    parteViralUSD = getSafeNumber(item.parteViralUSD, 0);
    porcentagemViral = (parteViralUSD / faturamentoUSD) * 100;
  } else {
    porcentagemViral = 100;
    parteViralUSD = faturamentoUSD;
  }

  const faturamentoBRL = faturamentoUSD * cambio;
  const parteViralBRL = parteViralUSD * cambio;

  return {
    faturamentoUSD,
    cambio,
    porcentagemViral,
    faturamentoBRL,
    parteViralUSD,
    parteViralBRL
  };
};

export const calculateRecipientPayout = (recipient, revenuesList = [], fallbackCambio = 0) => {
  const targetChannel = (recipient?.canal || '').toLowerCase().trim();
  if (!targetChannel || !Array.isArray(revenuesList)) {
    return { channelViralUSD: 0, channelViralBRL: 0, payoutUSD: 0, payoutBRL: 0 };
  }

  const matchedRevs = revenuesList.filter(
    r => (r?.channel || '').toLowerCase().trim() === targetChannel
  );

  if (matchedRevs.length === 0) {
    return { channelViralUSD: 0, channelViralBRL: 0, payoutUSD: 0, payoutBRL: 0 };
  }

  const pctRec = getSafeNumber(recipient?.porcentagem, 0) / 100;

  return matchedRevs.reduce(
    (acc, rev) => {
      const m = getRevenueMetrics(rev, fallbackCambio);
      return {
        channelViralUSD: acc.channelViralUSD + m.parteViralUSD,
        channelViralBRL: acc.channelViralBRL + m.parteViralBRL,
        payoutUSD: acc.payoutUSD + m.parteViralUSD * pctRec,
        payoutBRL: acc.payoutBRL + m.parteViralBRL * pctRec
      };
    },
    { channelViralUSD: 0, channelViralBRL: 0, payoutUSD: 0, payoutBRL: 0 }
  );
};
