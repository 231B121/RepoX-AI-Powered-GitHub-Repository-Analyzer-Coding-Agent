const Groq = require("groq-sdk");
const { GoogleGenerativeAI } = require("@google/generative-ai");

async function generateWithGroq({ system, prompt }) {
  const groq = new Groq({ apiKey: process.env.GROQ_API_KEY });
  const completion = await groq.chat.completions.create({
    messages: [
      ...(system ? [{ role: "system", content: system }] : []),
      { role: "user", content: prompt },
    ],
    model: process.env.GROQ_MODEL || "llama-3.3-70b-versatile",
    temperature: 0.2,
  });
  return completion.choices[0]?.message?.content || "";
}

async function generateWithGemini({ system, prompt }) {
  const genAI = new GoogleGenerativeAI(process.env.GEMINI_API_KEY);
  const model = genAI.getGenerativeModel({ model: "gemini-flash-latest" });
  const result = await model.generateContent([
    ...(system ? [{ text: system }] : []),
    { text: prompt },
  ]);
  return result.response.text();
}

function getAgentClient() {
  const hasGroq = Boolean(process.env.GROQ_API_KEY);
  const hasGemini = Boolean(process.env.GEMINI_API_KEY);

  if (!hasGroq && !hasGemini) {
    throw new Error("Neither GROQ_API_KEY nor GEMINI_API_KEY is defined in environment variables");
  }

  return {
    provider: hasGroq ? "groq" : "gemini",
    async generate({ system, prompt }) {
      if (hasGroq) {
        try {
          return await generateWithGroq({ system, prompt });
        } catch (groqErr) {
          if (!hasGemini) throw groqErr;
          console.warn("[Agent] Groq failed, falling back to Gemini:", groqErr.message);
        }
      }
      return generateWithGemini({ system, prompt });
    },
  };
}

module.exports = { getAgentClient };
