import React, { createContext, useContext, useState, useEffect, useRef } from 'react';
import { 
  INITIAL_PARTNERS, 
  DEFAULT_EXCHANGE_RATE, 
  INITIAL_MONTHS, 
  INITIAL_REVENUES, 
  INITIAL_EXPENSES,
  INITIAL_RECIPIENTS
} from '../data/initialData';
import { 
  getStoredFirebaseConfig, 
  saveFirebaseConfig, 
  clearFirebaseConfig, 
  initializeFirebaseService, 
  subscribeToViralFXData, 
  pushDataToFirestore,
  fetchCurrentFirestoreData
} from '../firebase/firestoreService';
import { getSafeNumber, getRevenueMetrics } from '../utils/financialCalculations';

const FinancialContext = createContext();

export const MONTH_NAMES = [
  { num: '01', short: 'Jan', full: 'Janeiro' },
  { num: '02', short: 'Fev', full: 'Fevereiro' },
  { num: '03', short: 'Mar', full: 'Março' },
  { num: '04', short: 'Abr', full: 'Abril' },
  { num: '05', short: 'Mai', full: 'Maio' },
  { num: '06', short: 'Jun', full: 'Junho' },
  { num: '07', short: 'Jul', full: 'Julho' },
  { num: '08', short: 'Ago', full: 'Agosto' },
  { num: '09', short: 'Set', full: 'Setembro' },
  { num: '10', short: 'Out', full: 'Outubro' },
  { num: '11', short: 'Nov', full: 'Novembro' },
  { num: '12', short: 'Dez', full: 'Dezembro' },
];

const DEFAULT_PARTNER_PASSWORDS = {
  Fabio: 'Viral420*',
  Luiz: 'Viral420*'
};

const getStoredPartnerPasswords = () => {
  try {
    const saved = localStorage.getItem('viralfx_partner_passwords');
    if (saved) {
      const parsed = JSON.parse(saved);
      return { ...DEFAULT_PARTNER_PASSWORDS, ...parsed };
    }
  } catch (e) {
    console.error('Erro ao ler senhas dos sócios', e);
  }
  return DEFAULT_PARTNER_PASSWORDS;
};

const isMonthKey = (k) => /^\d{4}-\d{2}$/.test(k);

const dedupeExpenses = (items) => {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  return items.filter(item => {
    if (!item || !item.descricao) return false;
    const key = `${item.id || ''}-${item.descricao.toLowerCase().trim()}-${item.valorBRL}-${item.pagoPor}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const dedupeRevenues = (items) => {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  return items.filter(item => {
    if (!item || !item.channel) return false;
    const key = `${item.id || ''}-${item.channel.toLowerCase().trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const dedupeRecipients = (items) => {
  if (!Array.isArray(items)) return [];
  const seen = new Set();
  return items.filter(item => {
    if (!item || !item.nome) return false;
    const key = `${item.id || ''}-${item.nome.toLowerCase().trim()}-${(item.canal || '').toLowerCase().trim()}`;
    if (seen.has(key)) return false;
    seen.add(key);
    return true;
  });
};

const sanitizeDataMap = (mapObj, defaultData, mode = 'expense') => {
  if (!mapObj || typeof mapObj !== 'object') return defaultData;
  const clean = {};
  Object.keys(mapObj).forEach(k => {
    if (isMonthKey(k) && Array.isArray(mapObj[k])) {
      if (mode === 'expense') clean[k] = dedupeExpenses(mapObj[k]);
      else if (mode === 'revenue') clean[k] = dedupeRevenues(mapObj[k]);
      else clean[k] = dedupeRecipients(mapObj[k]);
    }
  });
  return Object.keys(clean).length > 0 ? clean : defaultData;
};

const parseSavedMonthKey = (savedKey) => {
  if (!savedKey || typeof savedKey !== 'string') return { year: '2026', monthNum: '09' };
  const parts = savedKey.split('-');
  if (parts.length >= 2) {
    const y = parseInt(parts[0]);
    const m = parseInt(parts[1]);
    const safeYear = (!isNaN(y) && y >= 2026 && y <= 2035) ? y.toString() : '2026';
    const safeMonth = (!isNaN(m) && m >= 1 && m <= 12) ? m.toString().padStart(2, '0') : '09';
    return { year: safeYear, monthNum: safeMonth };
  }
  const parsedY = parseInt(savedKey);
  const safeYear = (!isNaN(parsedY) && parsedY >= 2026 && parsedY <= 2035) ? parsedY.toString() : '2026';
  return { year: safeYear, monthNum: '09' };
};

export const FinancialProvider = ({ children }) => {
  // Authentication State
  const [currentUser, setCurrentUser] = useState(() => {
    return localStorage.getItem('viralfx_user') || null;
  });

  // Individual Passwords State per Partner
  const [partnerPasswords, setPartnerPasswords] = useState(getStoredPartnerPasswords);

  const partnerPasswordsRef = useRef(partnerPasswords);
  useEffect(() => {
    partnerPasswordsRef.current = partnerPasswords;
    localStorage.setItem('viralfx_partner_passwords', JSON.stringify(partnerPasswords));
  }, [partnerPasswords]);

  // Selected Year & Month Number
  const [currentYear, setCurrentYear] = useState(() => {
    const saved = localStorage.getItem('viralfx_current_month');
    return parseSavedMonthKey(saved).year;
  });

  const [currentMonthNum, setCurrentMonthNum] = useState(() => {
    const saved = localStorage.getItem('viralfx_current_month');
    return parseSavedMonthKey(saved).monthNum;
  });

  const currentMonthKey = `${currentYear}-${currentMonthNum}`;

  // Months Map / Active list
  const [months, setMonths] = useState(() => {
    const saved = localStorage.getItem('viralfx_months');
    return saved ? JSON.parse(saved) : INITIAL_MONTHS;
  });

  // Revenues Data Map
  const [revenues, setRevenues] = useState(() => {
    const saved = localStorage.getItem('viralfx_revenues');
    if (!saved) return INITIAL_REVENUES;
    try {
      return sanitizeDataMap(JSON.parse(saved), INITIAL_REVENUES, 'revenue');
    } catch (e) {
      return INITIAL_REVENUES;
    }
  });

  // Expenses Data Map
  const [expenses, setExpenses] = useState(() => {
    const saved = localStorage.getItem('viralfx_expenses');
    if (!saved) return INITIAL_EXPENSES;
    try {
      return sanitizeDataMap(JSON.parse(saved), INITIAL_EXPENSES, 'expense');
    } catch (e) {
      return INITIAL_EXPENSES;
    }
  });

  // Recipients Data Map (Recebedores de Rev Share)
  const [recipients, setRecipients] = useState(() => {
    const saved = localStorage.getItem('viralfx_recipients');
    if (!saved) return INITIAL_RECIPIENTS;
    try {
      return sanitizeDataMap(JSON.parse(saved), INITIAL_RECIPIENTS, 'recipient');
    } catch (e) {
      return INITIAL_RECIPIENTS;
    }
  });

  // Live Exchange Rate
  const [liveExchangeRate, setLiveExchangeRate] = useState(DEFAULT_EXCHANGE_RATE);
  const [exchangeRateLoading, setExchangeRateLoading] = useState(false);
  const [exchangeRateLastUpdated, setExchangeRateLastUpdated] = useState(null);

  // Firebase Cloud Sync State
  const [firebaseConfig, setFirebaseConfig] = useState(getStoredFirebaseConfig());
  const [isFirebaseConnected, setIsFirebaseConnected] = useState(false);
  const [lastCloudSync, setLastCloudSync] = useState(null);
  const dbRef = useRef(null);

  // Sync state to Firestore with ref-guaranteed partner passwords
  const syncToCloud = async (newMonths, newRevenues, newExpenses, newRecipients = recipients, explicitPassMap = null) => {
    if (dbRef.current) {
      const activePassMap = explicitPassMap || partnerPasswordsRef.current || getStoredPartnerPasswords();
      const success = await pushDataToFirestore(dbRef.current, {
        months: newMonths,
        revenues: newRevenues,
        expenses: newExpenses,
        recipients: newRecipients,
        partnerPasswords: activePassMap
      }, currentUser || 'Sócio');

      if (success) {
        setLastCloudSync(new Date().toLocaleTimeString('pt-BR'));
      }
    }
  };

  // Initialize Firebase when config changes
  useEffect(() => {
    if (firebaseConfig) {
      const res = initializeFirebaseService(firebaseConfig);
      if (res && res.db) {
        dbRef.current = res.db;
        setIsFirebaseConnected(true);

        const unsubscribe = subscribeToViralFXData(res.db, (remoteData) => {
          if (remoteData) {
            if (remoteData.months) setMonths(remoteData.months);
            if (remoteData.revenues) setRevenues(sanitizeDataMap(remoteData.revenues, INITIAL_REVENUES, 'revenue'));
            if (remoteData.expenses) setExpenses(sanitizeDataMap(remoteData.expenses, INITIAL_EXPENSES, 'expense'));
            if (remoteData.recipients) setRecipients(sanitizeDataMap(remoteData.recipients, INITIAL_RECIPIENTS, 'recipient'));
            
            // Synchronize individual partner passwords from cloud
            if (remoteData.partnerPasswords && typeof remoteData.partnerPasswords === 'object') {
              const mergedPass = { ...DEFAULT_PARTNER_PASSWORDS, ...remoteData.partnerPasswords };
              setPartnerPasswords(mergedPass);
              partnerPasswordsRef.current = mergedPass;
              localStorage.setItem('viralfx_partner_passwords', JSON.stringify(mergedPass));
            }

            setLastCloudSync(new Date().toLocaleTimeString('pt-BR'));
          }
        });

        return () => unsubscribe();
      } else {
        setIsFirebaseConnected(false);
      }
    } else {
      dbRef.current = null;
      setIsFirebaseConnected(false);
    }
  }, [firebaseConfig]);

  // Sync to LocalStorage
  useEffect(() => {
    if (currentUser) localStorage.setItem('viralfx_user', currentUser);
    else localStorage.removeItem('viralfx_user');
  }, [currentUser]);

  useEffect(() => {
    localStorage.setItem('viralfx_current_month', currentMonthKey);
  }, [currentMonthKey]);

  useEffect(() => {
    localStorage.setItem('viralfx_months', JSON.stringify(months));
  }, [months]);

  useEffect(() => {
    localStorage.setItem('viralfx_revenues', JSON.stringify(revenues));
  }, [revenues]);

  useEffect(() => {
    localStorage.setItem('viralfx_expenses', JSON.stringify(expenses));
  }, [expenses]);

  useEffect(() => {
    localStorage.setItem('viralfx_recipients', JSON.stringify(recipients));
  }, [recipients]);

  // Change Password Action for a specific partner
  const changePassword = (partnerName, currentPass, newPass) => {
    const targetPartner = partnerName || currentUser || 'Fabio';
    const activeMap = partnerPasswordsRef.current || getStoredPartnerPasswords();
    const currentActivePass = activeMap[targetPartner] || 'Viral420*';

    if (currentPass !== currentActivePass) {
      return { success: false, error: `A senha atual do perfil ${targetPartner} está incorreta.` };
    }
    if (!newPass || newPass.trim().length < 4) {
      return { success: false, error: 'A nova senha deve ter pelo menos 4 caracteres.' };
    }

    const cleanPass = newPass.trim();
    const updatedMap = {
      ...activeMap,
      [targetPartner]: cleanPass
    };

    setPartnerPasswords(updatedMap);
    partnerPasswordsRef.current = updatedMap;
    localStorage.setItem('viralfx_partner_passwords', JSON.stringify(updatedMap));

    syncToCloud(months, revenues, expenses, recipients, updatedMap);
    return { success: true };
  };

  // Check login password for a partner in real-time directly against cloud database
  const verifyPartnerPassword = async (partnerName, inputPass) => {
    let activeMap = partnerPasswordsRef.current || getStoredPartnerPasswords();

    if (dbRef.current) {
      const remoteData = await fetchCurrentFirestoreData(dbRef.current);
      if (remoteData && remoteData.partnerPasswords && typeof remoteData.partnerPasswords === 'object') {
        activeMap = { ...DEFAULT_PARTNER_PASSWORDS, ...remoteData.partnerPasswords };
        setPartnerPasswords(activeMap);
        partnerPasswordsRef.current = activeMap;
        localStorage.setItem('viralfx_partner_passwords', JSON.stringify(activeMap));
      }
    }

    const expectedPass = activeMap[partnerName] || 'Viral420*';
    return inputPass.trim() === expectedPass;
  };

  // Fetch live USD/BRL rate
  const fetchExchangeRate = async () => {
    setExchangeRateLoading(true);
    try {
      const res = await fetch('https://economia.awesomeapi.com.br/json/last/USD-BRL');
      const data = await res.json();
      if (data && data.USDBRL) {
        const rate = parseFloat(data.USDBRL.bid);
        if (!isNaN(rate) && rate > 0) {
          setLiveExchangeRate(rate);
          setExchangeRateLastUpdated(new Date().toLocaleTimeString('pt-BR'));
        }
      }
    } catch (err) {
      console.warn('Não foi possível buscar câmbio online, usando valor padrão', err);
    } finally {
      setExchangeRateLoading(false);
    }
  };

  useEffect(() => {
    fetchExchangeRate();
  }, []);

  // Helper: Find previous month key for expenses/revenues/recipients
  const getPreviousAvailableMonthKey = (targetKey, dataMap) => {
    const allKeys = Object.keys(dataMap).filter(k => isMonthKey(k) && (dataMap[k] || []).length > 0).sort();
    const idx = allKeys.indexOf(targetKey);
    if (idx > 0) return allKeys[idx - 1];
    const earlierKeys = Object.keys(dataMap).filter(k => isMonthKey(k) && k < targetKey && (dataMap[k] || []).length > 0).sort();
    if (earlierKeys.length > 0) return earlierKeys[earlierKeys.length - 1];
    return '2026-07';
  };

  // Helper: Propagate fixed expenses from previous month
  const propagateFixedExpenses = (targetMonthKey, sourceMonthKey = null) => {
    const srcKey = sourceMonthKey || getPreviousAvailableMonthKey(targetMonthKey, expenses);
    const sourceExpenses = expenses[srcKey] || [];
    const fixedOnly = sourceExpenses.filter(e => e.categoria === 'Fixo');

    if (fixedOnly.length === 0) return 0;

    const existingTargetExpenses = expenses[targetMonthKey] || [];
    const targetDescriptions = new Set(existingTargetExpenses.map(e => e.descricao.toLowerCase().trim()));

    const newFixedItems = [];
    fixedOnly.forEach((item, index) => {
      const descClean = item.descricao.toLowerCase().trim();
      if (!targetDescriptions.has(descClean)) {
        newFixedItems.push({
          ...item,
          id: `exp-fix-${targetMonthKey}-${index}-${descClean.replace(/\s+/g, '_')}`,
          vencimento: `${targetMonthKey}-01`,
        });
      }
    });

    if (newFixedItems.length > 0) {
      const updatedExpenses = {
        ...expenses,
        [targetMonthKey]: dedupeExpenses([...(expenses[targetMonthKey] || []), ...newFixedItems])
      };
      setExpenses(updatedExpenses);
      syncToCloud(months, revenues, updatedExpenses, recipients);
    }

    return newFixedItems.length;
  };

  // Helper: Propagate revenue channels from previous month
  const propagateRevenueChannels = (targetMonthKey, sourceMonthKey = null) => {
    const srcKey = sourceMonthKey || getPreviousAvailableMonthKey(targetMonthKey, revenues);
    const sourceRevenues = revenues[srcKey] || [];

    if (sourceRevenues.length === 0) return 0;

    const existingTargetRevenues = revenues[targetMonthKey] || [];
    const targetChannels = new Set(existingTargetRevenues.map(r => r.channel.toLowerCase().trim()));

    const newChannelItems = [];
    sourceRevenues.forEach((item, index) => {
      const chanClean = item.channel.toLowerCase().trim();
      if (!targetChannels.has(chanClean)) {
        newChannelItems.push({
          id: `rev-chan-${targetMonthKey}-${index}-${chanClean.replace(/\s+/g, '_')}`,
          channel: item.channel,
          faturamentoUSD: 0,
          cambio: liveExchangeRate,
          porcentagemViral: item.porcentagemViral !== undefined ? item.porcentagemViral : 100,
          parteViralUSD: 0
        });
      }
    });

    if (newChannelItems.length > 0) {
      const updatedRevenues = {
        ...revenues,
        [targetMonthKey]: dedupeRevenues([...(revenues[targetMonthKey] || []), ...newChannelItems])
      };
      setRevenues(updatedRevenues);
      syncToCloud(months, updatedRevenues, expenses, recipients);
    }

    return newChannelItems.length;
  };

  // Helper: Propagate recipients from previous month
  const propagateRecipients = (targetMonthKey, sourceMonthKey = null) => {
    const srcKey = sourceMonthKey || getPreviousAvailableMonthKey(targetMonthKey, recipients);
    const sourceRecipients = recipients[srcKey] || [];

    if (sourceRecipients.length === 0) return 0;

    const existingTargetRecipients = recipients[targetMonthKey] || [];
    const targetKeys = new Set(existingTargetRecipients.map(r => `${r.nome.toLowerCase().trim()}-${(r.canal || '').toLowerCase().trim()}`));

    const newRecipientItems = [];
    sourceRecipients.forEach((item, index) => {
      const itemKey = `${item.nome.toLowerCase().trim()}-${(item.canal || '').toLowerCase().trim()}`;
      if (!targetKeys.has(itemKey)) {
        newRecipientItems.push({
          ...item,
          id: `rec-prop-${targetMonthKey}-${index}-${Math.random().toString(36).substring(2, 6)}`,
        });
      }
    });

    if (newRecipientItems.length > 0) {
      const updatedRecipients = {
        ...recipients,
        [targetMonthKey]: dedupeRecipients([...(recipients[targetMonthKey] || []), ...newRecipientItems])
      };
      setRecipients(updatedRecipients);
      syncToCloud(months, revenues, expenses, updatedRecipients);
    }

    return newRecipientItems.length;
  };

  // Select Month by Month Number ('01' to '12') and Year ('2026')
  const selectMonth = (monthNum, year = currentYear) => {
    const safeY = (year && !isNaN(parseInt(year))) ? parseInt(year).toString() : '2026';
    const safeM = (monthNum && !isNaN(parseInt(monthNum))) ? parseInt(monthNum).toString().padStart(2, '0') : '09';
    const monthKey = `${safeY}-${safeM}`;

    const monthObj = MONTH_NAMES.find(m => m.num === safeM) || MONTH_NAMES[8];
    const label = `${monthObj.full} / ${safeY}`;

    let updatedMonths = [...months];
    if (!months.some(m => m.key === monthKey)) {
      updatedMonths = [...months, { key: monthKey, label }].sort((a, b) => a.key.localeCompare(b.key));
      setMonths(updatedMonths);
    }

    setCurrentYear(safeY);
    setCurrentMonthNum(safeM);
  };

  const changeYear = (newYear) => {
    const parsedY = parseInt(newYear);
    const safeY = (!isNaN(parsedY) && parsedY >= 2026 && parsedY <= 2035) ? parsedY.toString() : '2026';
    selectMonth(currentMonthNum, safeY);
  };

  // Actions for Revenues
  const addRevenue = (monthKey, revenueItem) => {
    const fatUSD = getSafeNumber(revenueItem.faturamentoUSD, 0);
    const pctViral = getSafeNumber(revenueItem.porcentagemViral, 100);
    const rawCambio = getSafeNumber(revenueItem.cambio, 0);
    const cambio = rawCambio > 0 ? rawCambio : getSafeNumber(liveExchangeRate, 0);
    const parteUSD = fatUSD * (pctViral / 100);

    const newItem = {
      id: `rev-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      channel: revenueItem.channel || 'Novo Canal',
      faturamentoUSD: fatUSD,
      cambio,
      porcentagemViral: pctViral,
      parteViralUSD: parteUSD,
    };
    const updated = {
      ...revenues,
      [monthKey]: dedupeRevenues([...(revenues[monthKey] || []), newItem])
    };
    setRevenues(updated);
    syncToCloud(months, updated, expenses, recipients);
  };

  const updateRevenue = (monthKey, id, updatedFields) => {
    const updated = {
      ...revenues,
      [monthKey]: (revenues[monthKey] || []).map(item => {
        if (item.id !== id) return item;

        const merged = { ...item, ...updatedFields };
        const metrics = getRevenueMetrics(merged, liveExchangeRate);

        return {
          ...merged,
          faturamentoUSD: metrics.faturamentoUSD,
          cambio: metrics.cambio,
          porcentagemViral: metrics.porcentagemViral,
          parteViralUSD: metrics.parteViralUSD
        };
      })
    };
    setRevenues(updated);
    syncToCloud(months, updated, expenses, recipients);
  };

  const applyExchangeRateToMonth = (monthKey, newRate) => {
    const safeRate = getSafeNumber(newRate, liveExchangeRate);
    if (safeRate <= 0) return;

    const currentList = revenues[monthKey] || [];
    if (currentList.length === 0) return;

    const updated = {
      ...revenues,
      [monthKey]: currentList.map(item => {
        const metrics = getRevenueMetrics(item, safeRate);
        return {
          ...item,
          faturamentoUSD: metrics.faturamentoUSD,
          cambio: safeRate,
          porcentagemViral: metrics.porcentagemViral,
          parteViralUSD: metrics.parteViralUSD
        };
      })
    };
    setRevenues(updated);
    syncToCloud(months, updated, expenses, recipients);
  };

  const deleteRevenue = (monthKey, id) => {
    const updated = {
      ...revenues,
      [monthKey]: (revenues[monthKey] || []).filter(item => item.id !== id)
    };
    setRevenues(updated);
    syncToCloud(months, updated, expenses, recipients);
  };

  // Actions for Expenses
  const addExpense = (monthKey, expenseItem) => {
    const newItem = {
      id: `exp-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      vencimento: expenseItem.vencimento || `${monthKey}-01`,
      descricao: expenseItem.descricao || 'Nova Despesa',
      categoria: expenseItem.categoria || 'Variável',
      pagoPor: expenseItem.pagoPor || currentUser || 'Fabio',
      valorBRL: parseFloat(expenseItem.valorBRL || 0),
    };
    const updated = {
      ...expenses,
      [monthKey]: dedupeExpenses([...(expenses[monthKey] || []), newItem])
    };
    setExpenses(updated);
    syncToCloud(months, revenues, updated, recipients);
  };

  const updateExpense = (monthKey, id, updatedFields) => {
    const updated = {
      ...expenses,
      [monthKey]: (expenses[monthKey] || []).map(item => item.id === id ? { ...item, ...updatedFields } : item)
    };
    setExpenses(updated);
    syncToCloud(months, revenues, updated, recipients);
  };

  const deleteExpense = (monthKey, id) => {
    const updated = {
      ...expenses,
      [monthKey]: (expenses[monthKey] || []).filter(item => item.id !== id)
    };
    setExpenses(updated);
    syncToCloud(months, revenues, updated, recipients);
  };

  // Actions for Recipients (Recebedores de Revenue Share)
  const addRecipient = (monthKey, recipientItem) => {
    const newItem = {
      id: `rec-${Date.now()}-${Math.random().toString(36).substring(2, 6)}`,
      nome: recipientItem.nome || 'Novo Recebedor',
      canal: recipientItem.canal || '',
      porcentagem: getSafeNumber(recipientItem.porcentagem, 10),
      observacao: recipientItem.observacao || ''
    };
    const updated = {
      ...recipients,
      [monthKey]: dedupeRecipients([...(recipients[monthKey] || []), newItem])
    };
    setRecipients(updated);
    syncToCloud(months, revenues, expenses, updated);
  };

  const updateRecipient = (monthKey, id, updatedFields) => {
    const normalizedFields =
      updatedFields.porcentagem !== undefined
        ? { ...updatedFields, porcentagem: getSafeNumber(updatedFields.porcentagem, 0) }
        : updatedFields;

    const updated = {
      ...recipients,
      [monthKey]: (recipients[monthKey] || []).map(item => item.id === id ? { ...item, ...normalizedFields } : item)
    };
    setRecipients(updated);
    syncToCloud(months, revenues, expenses, updated);
  };

  const deleteRecipient = (monthKey, id) => {
    const updated = {
      ...recipients,
      [monthKey]: (recipients[monthKey] || []).filter(item => item.id !== id)
    };
    setRecipients(updated);
    syncToCloud(months, revenues, expenses, updated);
  };

  // Configure Firebase Credentials
  const updateFirebaseCredentials = (configObj) => {
    saveFirebaseConfig(configObj);
    setFirebaseConfig(configObj);
  };

  const disconnectFirebase = () => {
    clearFirebaseConfig();
    setFirebaseConfig(null);
  };

  // Login / Logout
  const login = (partnerName) => setCurrentUser(partnerName);
  const logout = () => setCurrentUser(null);

  // Reset to default data
  const resetToDefaults = () => {
    localStorage.removeItem('viralfx_revenues');
    localStorage.removeItem('viralfx_expenses');
    localStorage.removeItem('viralfx_recipients');
    localStorage.removeItem('viralfx_months');
    setMonths(INITIAL_MONTHS);
    setRevenues(INITIAL_REVENUES);
    setExpenses(INITIAL_EXPENSES);
    setRecipients(INITIAL_RECIPIENTS);
    setCurrentYear('2026');
    setCurrentMonthNum('09');
  };

  // Export / Import
  const exportData = () => {
    const dataObj = {
      months,
      revenues,
      expenses,
      recipients,
      exportDate: new Date().toISOString()
    };
    const jsonStr = JSON.stringify(dataObj, null, 2);
    const blob = new Blob([jsonStr], { type: 'application/json' });
    const url = URL.createObjectURL(blob);
    const a = document.createElement('a');
    a.href = url;
    a.download = `viralfx_financeiro_${currentMonthKey}.json`;
    a.click();
    URL.revokeObjectURL(url);
  };

  const importData = (jsonData) => {
    try {
      const parsed = typeof jsonData === 'string' ? JSON.parse(jsonData) : jsonData;
      if (parsed.months && parsed.revenues && parsed.expenses) {
        setMonths(parsed.months);
        setRevenues(sanitizeDataMap(parsed.revenues, INITIAL_REVENUES, 'revenue'));
        setExpenses(sanitizeDataMap(parsed.expenses, INITIAL_EXPENSES, 'expense'));
        if (parsed.recipients) setRecipients(sanitizeDataMap(parsed.recipients, INITIAL_RECIPIENTS, 'recipient'));
        syncToCloud(parsed.months, parsed.revenues, parsed.expenses, parsed.recipients || recipients);
        return true;
      }
    } catch (e) {
      console.error('Erro ao importar JSON', e);
    }
    return false;
  };

  return (
    <FinancialContext.Provider value={{
      currentUser,
      login,
      logout,
      partnerPasswords,
      verifyPartnerPassword,
      changePassword,
      partners: INITIAL_PARTNERS,
      currentYear,
      currentMonthNum,
      currentMonthKey,
      selectMonth,
      changeYear,
      months,
      MONTH_NAMES,
      revenues: revenues[currentMonthKey] || [],
      allRevenues: revenues,
      expenses: expenses[currentMonthKey] || [],
      allExpenses: expenses,
      recipients: recipients[currentMonthKey] || [],
      allRecipients: recipients,
      addRevenue,
      updateRevenue,
      applyExchangeRateToMonth,
      deleteRevenue,
      addExpense,
      updateExpense,
      deleteExpense,
      addRecipient,
      updateRecipient,
      deleteRecipient,
      propagateFixedExpenses,
      propagateRevenueChannels,
      propagateRecipients,
      liveExchangeRate,
      exchangeRateLoading,
      exchangeRateLastUpdated,
      fetchExchangeRate,
      resetToDefaults,
      exportData,
      importData,
      isFirebaseConnected,
      lastCloudSync,
      firebaseConfig,
      updateFirebaseCredentials,
      disconnectFirebase
    }}>
      {children}
    </FinancialContext.Provider>
  );
};

export const useFinancial = () => {
  const context = useContext(FinancialContext);
  if (!context) {
    throw new Error('useFinancial deve ser usado dentro de FinancialProvider');
  }
  return context;
};
