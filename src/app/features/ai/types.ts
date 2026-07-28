export type AiMode = "live" | "demo";

export type GeneratedAsset = {
  generationId: string;
  imageUrl: string;
  mode: AiMode;
  status: "completed";
};

export type AiGuideMessage = { role: "user" | "assistant"; content: string };

export type AiDesignBrief = {
  theme: string;
  style: string;
  colors: string[];
  personalization: string[];
  useCase: string;
  constraints: string[];
  designElements?: string[];
};

export type AiDesignConcept = {
  id: string;
  title: string;
  summary: string;
  keywords: string[];
  palette: string[];
  designMoves: string[];
  generationPrompt: string;
};

export type AiGuideResponse = {
  mode: AiMode;
  status: "needs_clarification" | "ready_to_generate";
  reply: string;
  nextQuestion: string;
  missingFields: string[];
  brief: AiDesignBrief;
  concepts: AiDesignConcept[];
  generationPrompt: string;
  responseId?: string;
};

export type GenerateProductInput = {
  templateId: string;
  title: string;
  productType: string;
  source: string;
  sourceImageUrl: string;
  referenceImage?: string;
  prompt: string;
  attributes: Record<string, string | undefined>;
};

export type GuideProductInput = GenerateProductInput & { history: AiGuideMessage[] };

export type GenerateSceneInput = {
  title: string;
  productType: string;
  sourceImageUrl: string;
  productImageUrls?: string[];
  referenceImage?: string;
  prompt?: string;
};
