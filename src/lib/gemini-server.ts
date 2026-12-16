import { GoogleGenAI, ThinkingLevel, Type } from '@google/genai';
import type { Ingredient, MenuItem, Order } from '../types/rektrs.ts';
import type { MenuEngineeringReport } from './menu-engineering.ts';

export const GEMINI_MODELS = [
  'gemini-4-hydrogen',
  'gemini-2.5-flash',
  'gemini-2.5-pro',
  'gemini-2.5-flash-lite',
] as const;
export type GeminiModelId = (typeof GEMINI_MODELS)[number];
export const DEFAULT_GEMINI_MODEL: GeminiModelId = 'gemini-4-hydrogen';

export interface GeminiTenantOptions {
  apiKey?: string;
  model?: string;
}

export function normalizeGeminiModel(model?: string | null): GeminiModelId {
  return (GEMINI_MODELS as readonly string[]).includes(model || '')
    ? (model as GeminiModelId)
    : DEFAULT_GEMINI_MODEL;
}

function resolveGeminiApiKey(options?: GeminiTenantOptions): string {
  const apiKey = (options?.apiKey || process.env['GEMINI_API_KEY'] || '').trim();
  if (!apiKey || apiKey === 'MY_GEMINI_API_KEY') {
    throw new Error(
      'GEMINI_NOT_CONFIGURED: Add your Gemini API key in Admin > Live Integrations > Gemini AI, then enable it.'
    );
  }
  return apiKey;
}

function getGeminiClient(options?: GeminiTenantOptions): GoogleGenAI {
  return new GoogleGenAI({
    apiKey: resolveGeminiApiKey(options),
    httpOptions: {
      headers: {
        'User-Agent': 'zillbill-pos',
      },
    },
  });
}

/** Honest connectivity check: validates the key + model with Google, no fake success. */
export async function testGeminiConnection(
  options: GeminiTenantOptions
): Promise<{ ok: boolean; model: GeminiModelId; message: string }> {
  const model = normalizeGeminiModel(options.model);
  try {
    const ai = getGeminiClient(options);
    await ai.models.get({ model });
    return { ok: true, model, message: `Gemini connection verified for model ${model}.` };
  } catch (err) {
    const raw = err instanceof Error ? err.message : String(err);
    const message = /api key|permission|unauthenticated|401|403/i.test(raw)
      ? 'Gemini rejected this API key. Check the key in Google AI Studio and paste it again.'
      : /not found|404|model/i.test(raw)
        ? `Gemini model ${model} is not available for this key. Choose another model and test again.`
        : /quota|429|resource_exhausted/i.test(raw)
          ? 'Gemini quota is exhausted for this key. Check Google AI Studio billing/quota.'
          : 'Gemini connection test failed. Check the key and try again.';
    return { ok: false, model, message };
  }
}

export interface ParsedWhatsAppOrderResult {
  transcriptExtracted: string;
  items: Array<{
    itemId: string;
    name: string;
    qty: number;
    modifierNote: string;
  }>;
  deliveryArea: string;
  customerNotes: string;
  replyUrduEnglish: string;
  confidenceLabel: string;
}

export async function parseWhatsAppOrderWithGemini(
  rawText: string,
  catalog: MenuItem[],
  branchName: string,
  currency: string,
  audio?: { base64: string; mimeType: string },
  options?: GeminiTenantOptions
): Promise<ParsedWhatsAppOrderResult> {
  const ai = getGeminiClient(options);
  const menuContext = catalog
    .filter((c) => !c.soldOut86)
    .map((c) => ({
      id: c.id,
      name: c.name,
      urduName: c.urduName || '',
      category: c.category,
      priceMajor: Math.round(c.pricePaisa / 100),
    }));

  const textPrompt = `Customer WhatsApp message / voice note context: "${rawText || 'Listen to the attached Urdu/Roman-Urdu/English voice note and transcribe it accurately.'}"\nBranch: ${branchName}\nCurrency: ${currency}\nAvailable Menu Catalog JSON:\n${JSON.stringify(menuContext)}`;

  const contents = audio
    ? [
        { inlineData: { data: audio.base64, mimeType: audio.mimeType } },
        textPrompt,
      ]
    : textPrompt;

  const response = await ai.models.generateContent({
    model: normalizeGeminiModel(options?.model),
    contents,
    config: {
      systemInstruction:
        'You are the Rektrs Restaurant WhatsApp AI Order Assistant for Pakistan & GCC. Transcribe any attached Urdu/Punjabi/English voice note or read the text message, then parse it into exact catalog items from the provided JSON. Only return itemId values that strictly exist in the provided catalog. Infer delivery area if mentioned (default to the branch area otherwise). Write a warm, concise Roman Urdu + English confirmation reply (under 25 words).',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          transcriptExtracted: {
            type: Type.STRING,
            description: 'Clean verbatim transcript of the voice note or customer message',
          },
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                itemId: { type: Type.STRING, description: 'Exact id from the provided catalog JSON' },
                name: { type: Type.STRING, description: 'Matched catalog dish name' },
                qty: { type: Type.INTEGER, description: 'Positive integer quantity ordered' },
                modifierNote: { type: Type.STRING, description: 'Spice/sauce/prep note or empty string' },
              },
              required: ['itemId', 'name', 'qty', 'modifierNote'],
            },
          },
          deliveryArea: { type: Type.STRING, description: 'Extracted delivery locality/zone' },
          customerNotes: { type: Type.STRING, description: 'Special customer instructions' },
          replyUrduEnglish: { type: Type.STRING, description: 'Short polite confirmation reply in Roman Urdu/English' },
          confidenceLabel: { type: Type.STRING, description: 'High, Medium, or Needs Clarification' },
        },
        required: [
          'transcriptExtracted',
          'items',
          'deliveryArea',
          'customerNotes',
          'replyUrduEnglish',
          'confidenceLabel',
        ],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('Gemini returned an empty response while parsing the WhatsApp order.');
  }
  return JSON.parse(text) as ParsedWhatsAppOrderResult;
}

export interface AiPrepForecastResult {
  summary: string;
  peakWindow: string;
  recommendedThrottle: boolean;
  throttleReason: string;
  prepItems: Array<{
    dishName: string;
    recommendedQty: number;
    unit: string;
    riskLevel: 'LOW' | 'MEDIUM' | 'HIGH';
    rationale: string;
  }>;
  stockWarnings: string[];
}

export async function generatePrepForecastWithGemini(
  orders: Order[],
  catalog: MenuItem[],
  ingredients: Ingredient[],
  branchName: string,
  options?: GeminiTenantOptions
): Promise<AiPrepForecastResult> {
  const ai = getGeminiClient(options);
  const itemCounts: Record<string, number> = {};
  for (const ord of orders) {
    if (ord.status === 'VOIDED') continue;
    for (const line of ord.items) {
      itemCounts[line.name] = (itemCounts[line.name] || 0) + line.qty;
    }
  }

  const snapshot = {
    branchName,
    totalRecentOrders: orders.length,
    dishVelocity: itemCounts,
    lowStockIngredients: ingredients
      .filter((i) => i.stockQty <= i.reorderLevel * 1.4)
      .map((i) => ({ name: i.name, stockQty: i.stockQty, reorderLevel: i.reorderLevel, unit: i.unit })),
    catalogCount: catalog.length,
  };

  const response = await ai.models.generateContent({
    model: normalizeGeminiModel(options?.model),
    contents: `Analyze this live restaurant branch snapshot and generate an actionable kitchen morning prep & KDS throttling forecast:\n${JSON.stringify(snapshot)}`,
    config: {
      systemInstruction:
        'You are the Rektrs AI Kitchen Operations Forecaster (E-06). Produce concise, practical prep quantities for key menu dishes based on real dish velocity and ingredient stock levels. Keep all rationales under 14 words.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          summary: { type: Type.STRING },
          peakWindow: { type: Type.STRING, description: 'e.g. 7:30 PM – 10:30 PM PKT' },
          recommendedThrottle: { type: Type.BOOLEAN },
          throttleReason: { type: Type.STRING },
          prepItems: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                dishName: { type: Type.STRING },
                recommendedQty: { type: Type.INTEGER },
                unit: { type: Type.STRING },
                riskLevel: { type: Type.STRING, description: 'LOW, MEDIUM, or HIGH' },
                rationale: { type: Type.STRING },
              },
              required: ['dishName', 'recommendedQty', 'unit', 'riskLevel', 'rationale'],
            },
          },
          stockWarnings: {
            type: Type.ARRAY,
            items: { type: Type.STRING },
          },
        },
        required: ['summary', 'peakWindow', 'recommendedThrottle', 'throttleReason', 'prepItems', 'stockWarnings'],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('Gemini returned an empty prep forecast response.');
  }
  return JSON.parse(text) as AiPrepForecastResult;
}

export interface MenuEngineeringAdviceResult {
  executiveHeadline: string;
  projectedMonthlyProfitUpliftMajor: number;
  pricingActions: Array<{
    itemId: string;
    dishName: string;
    quadrant: 'STAR' | 'PLOWHORSE' | 'PUZZLE' | 'DOG';
    currentPriceMajor: number;
    suggestedPriceMajor: number;
    rationale: string;
  }>;
  recipeCostActions: Array<{
    dishName: string;
    targetIngredient: string;
    actionPlan: string;
    estimatedSavingPct: number;
  }>;
  comboOpportunities: Array<{
    comboTitle: string;
    itemsIncluded: string[];
    suggestedPriceMajor: number;
    strategicGoal: string;
  }>;
  pruneOrReposition: Array<{
    dishName: string;
    verdict: 'REPOSITION' | 'REWORK' | 'PRUNE';
    reason: string;
  }>;
}

export async function generateMenuEngineeringAdviceWithGemini(
  report: MenuEngineeringReport,
  ingredients: Ingredient[],
  branchName: string,
  currency: string,
  options?: GeminiTenantOptions
): Promise<MenuEngineeringAdviceResult> {
  const ai = getGeminiClient(options);

  const compactSnapshot = {
    branchName,
    currency,
    weightedFoodCostPct: report.weightedFoodCostPct,
    avgContributionMarginMajor: Math.round(report.avgContributionMarginPaisa / 100),
    popularityBenchmarkPct: report.popularityBenchmarkPct,
    totalUnitsSold: report.totalUnitsSold,
    quadrantCounts: report.quadrantCounts,
    dishes: report.items.map((d) => ({
      itemId: d.itemId,
      name: d.name,
      category: d.category,
      quadrant: d.quadrant,
      priceMajor: Math.round(d.sellingPricePaisa / 100),
      cogsMajor: Math.round(d.recipeCostPaisa / 100),
      unitMarginMajor: Math.round(d.unitMarginPaisa / 100),
      foodCostPct: d.foodCostPct,
      unitsSold: d.unitsSold,
      popularitySharePct: d.popularitySharePct,
      hasRecipe: d.hasRecipe,
    })),
    topCostIngredients: [...ingredients]
      .sort((a, b) => b.avgCostPaisa - a.avgCostPaisa)
      .slice(0, 8)
      .map((i) => ({
        name: i.name,
        unit: i.unit,
        avgCostMajor: Math.round(i.avgCostPaisa / 100),
      })),
  };

  const response = await ai.models.generateContent({
    model: normalizeGeminiModel(options?.model),
    contents: `Analyze this branch's live Kasavana & Smith BCG Menu Engineering profitability matrix and produce concrete, commercially realistic pricing, recipe cost-down, combo bundling, and repositioning actions:\n${JSON.stringify(compactSnapshot)}`,
    config: {
      systemInstruction:
        'You are a senior Restaurant Revenue & Menu Engineering Consultant specializing in South Asian / GCC QSR & Casual Dining economics. Use ONLY the exact dish names, itemId values, and prices from the provided JSON. Keep price increases realistic (typically +4% to +12% on Plowhorses or underpriced Stars), suggest pairing high-margin Puzzles with popular Stars in combos, and keep every rationale sharp and under 18 words.',
      thinkingConfig: { thinkingLevel: ThinkingLevel.LOW },
      responseMimeType: 'application/json',
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          executiveHeadline: { type: Type.STRING, description: '1-sentence strategic verdict on menu profitability' },
          projectedMonthlyProfitUpliftMajor: {
            type: Type.INTEGER,
            description: 'Estimated realistic monthly gross profit gain in major currency units',
          },
          pricingActions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                itemId: { type: Type.STRING },
                dishName: { type: Type.STRING },
                quadrant: { type: Type.STRING, description: 'STAR, PLOWHORSE, PUZZLE, or DOG' },
                currentPriceMajor: { type: Type.INTEGER },
                suggestedPriceMajor: { type: Type.INTEGER },
                rationale: { type: Type.STRING },
              },
              required: ['itemId', 'dishName', 'quadrant', 'currentPriceMajor', 'suggestedPriceMajor', 'rationale'],
            },
          },
          recipeCostActions: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                dishName: { type: Type.STRING },
                targetIngredient: { type: Type.STRING },
                actionPlan: { type: Type.STRING },
                estimatedSavingPct: { type: Type.INTEGER },
              },
              required: ['dishName', 'targetIngredient', 'actionPlan', 'estimatedSavingPct'],
            },
          },
          comboOpportunities: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                comboTitle: { type: Type.STRING },
                itemsIncluded: { type: Type.ARRAY, items: { type: Type.STRING } },
                suggestedPriceMajor: { type: Type.INTEGER },
                strategicGoal: { type: Type.STRING },
              },
              required: ['comboTitle', 'itemsIncluded', 'suggestedPriceMajor', 'strategicGoal'],
            },
          },
          pruneOrReposition: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                dishName: { type: Type.STRING },
                verdict: { type: Type.STRING, description: 'REPOSITION, REWORK, or PRUNE' },
                reason: { type: Type.STRING },
              },
              required: ['dishName', 'verdict', 'reason'],
            },
          },
        },
        required: [
          'executiveHeadline',
          'projectedMonthlyProfitUpliftMajor',
          'pricingActions',
          'recipeCostActions',
          'comboOpportunities',
          'pruneOrReposition',
        ],
      },
    },
  });

  const text = (response.text ?? '').trim();
  if (!text) {
    throw new Error('Gemini returned an empty response while analyzing Menu Engineering.');
  }
  return JSON.parse(text) as MenuEngineeringAdviceResult;
}

