const Groq = require("groq-sdk");
const { GoogleGenerativeAI } = require("@google/generative-ai");

function unwrapCodeFences(text) {
  if (text.includes("```")) {
    const match = text.match(/```(?:json)?\s*([\s\S]*?)\s*```/);
    if (match) {
      return match[1].trim();
    }
  }
  return text.trim();
}

async function callLLM({ system, prompt, maxTokens = 1024 }) {
  let lastError = null;

  // 1. Prioritize Groq API
  if (process.env.GROQ_API_KEY) {
    try {
      const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
      const response = await groq.chat.completions.create({
        messages: [
          ...(system ? [{ role: "system", content: system }] : []),
          { role: "user", content: prompt },
        ],
        model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
        max_tokens: maxTokens,
        temperature: 0.2,
      });

      return unwrapCodeFences(response.choices[0]?.message?.content || "");
    } catch (err) {
      lastError = err;
      console.warn("[LLM] Groq failed, trying fallback if configured:", err.message);
    }
  }

  // 2. Fallback to Gemini if GEMINI_API_KEY is available
  if (process.env.GEMINI_API_KEY) {
    try {
      const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
      const model = genAI.getGenerativeModel({
        model: "gemini-flash-latest",
        systemInstruction: system,
      });
      const result = await model.generateContent(prompt);
      return unwrapCodeFences(result.response.text());
    } catch (err) {
      lastError = err;
      console.warn("[LLM] Gemini failed, trying fallback if configured:", err.message);
    }
  }

  // 3. Fallback to Anthropic if ANTHROPIC_API_KEY is available
  if (process.env.ANTHROPIC_API_KEY) {
    try {
      const Anthropic = require("@anthropic-ai/sdk");
      const anthropic = new Anthropic({ apiKey: process.env.ANTHROPIC_API_KEY });
      const response = await anthropic.messages.create({
        model: "claude-sonnet-4-6",
        max_tokens: maxTokens,
        system,
        messages: [{ role: "user", content: prompt }],
      });

      return response.content
        .filter((block) => block.type === "text")
        .map((block) => block.text)
        .join("\n");
    } catch (err) {
      lastError = err;
    }
  }

  throw lastError || new Error(
    "No valid LLM provider configured. Please set GROQ_API_KEY in your .env file."
  );
}

module.exports = { callLLM };