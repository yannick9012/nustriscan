
import { GoogleGenAI, Type } from "@google/genai";
import { NutritionData, FoodLogEntry, DailyAnalysis } from "../types";

// Helper function to get the AI client.
// We instantiate it here to ensure we pick up the API_KEY after the user has "logged in" (selected a key).
const getAI = () => new GoogleGenAI({ apiKey: process.env.API_KEY });

export const analyzeFood = async (foodName: string, quantity: number, unit: string): Promise<NutritionData[]> => {
  if (!process.env.API_KEY) {
    throw new Error("请先登录以使用 AI 功能");
  }
  const ai = getAI();

  const prompt = `Analyze "${quantity}${unit} of ${foodName}". 
  
  Instructions:
  1. **CALCULATE TOTAL NUTRITION**: The values (calories, protein, fat, carbs, etc.) MUST be for the **TOTAL AMOUNT** of ${quantity} ${unit}. **DO NOT** return values per 100g unless the input amount is exactly 100g.
  2. **LANGUAGE**: The "name" and "description" **MUST** be in Simplified Chinese.
  3. **VARIANTS**:
     - If the input is a raw ingredient (e.g., "Potato"), provide 3 distinct common Chinese cooking methods (e.g., "土豆丝", "土豆泥", "烤土豆").
     - If the input is a prepared dish (e.g., "Kung Pao Chicken"), provide the standard restaurant version and 1-2 variations (e.g., "家常版", "低脂版").
  
  Ensure "name" is descriptive in Chinese.
  "description" should be a brief health tip or nutritional highlight in Chinese.`;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          items: {
            type: Type.ARRAY,
            items: {
              type: Type.OBJECT,
              properties: {
                name: { type: Type.STRING, description: "Chinese name including cooking method" },
                calories: { type: Type.NUMBER, description: `Total Calories for ${quantity}${unit}` },
                protein: { type: Type.NUMBER, description: `Total Protein in grams for ${quantity}${unit}` },
                fat: { type: Type.NUMBER, description: `Total fat in grams for ${quantity}${unit}` },
                carbs: { type: Type.NUMBER, description: `Total carbohydrates in grams for ${quantity}${unit}` },
                fiber: { type: Type.NUMBER, description: `Total fiber in grams for ${quantity}${unit}` },
                sugar: { type: Type.NUMBER, description: `Total sugars in grams for ${quantity}${unit}` },
                description: { type: Type.STRING, description: "A brief health tip in Chinese" }
              },
              required: ["name", "calories", "protein", "fat", "carbs", "fiber", "sugar", "description"],
            }
          }
        }
      },
    },
  });

  const text = response.text;
  if (!text) {
    throw new Error("No response from AI");
  }

  try {
    const result = JSON.parse(text);
    return result.items.map((item: any) => ({
        ...item,
        servingSize: `${quantity}${unit}`
    })) as NutritionData[];
  } catch (e) {
    console.error("Failed to parse JSON", e);
    throw new Error("AI response format error");
  }
};

export const analyzeCompositeDish = async (
  ingredients: { name: string; amount: number; unit: string }[],
  method: string
): Promise<NutritionData> => {
  if (!process.env.API_KEY) throw new Error("请先登录以使用 AI 功能");
  const ai = getAI();

  const itemsList = ingredients.map(i => `${i.name} (${i.amount}${i.unit})`).join(", ");
  
  const prompt = `
    Create a nutrition analysis for a custom composite dish.
    Ingredients: ${itemsList}.
    Cooking Method: ${method}.

    Task:
    1. Create a **Chinese name** for this dish based on ingredients and method (e.g., "清煮鸡胸肉西兰花").
    2. Calculate the **TOTAL nutritional content** for the **ENTIRE dish** (sum of all ingredients).
    3. Adjust values based on the cooking method (e.g., add oil calories for frying).
    4. Provide a brief health description **in Chinese**.
    
    Return a single JSON object.
  `;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          name: { type: Type.STRING, description: "Dish name in Chinese" },
          calories: { type: Type.NUMBER, description: "Total Calories for the whole dish" },
          protein: { type: Type.NUMBER, description: "Total Protein in grams" },
          fat: { type: Type.NUMBER, description: "Total Fat in grams" },
          carbs: { type: Type.NUMBER, description: "Total Carbs in grams" },
          fiber: { type: Type.NUMBER, description: "Total Fiber in grams" },
          sugar: { type: Type.NUMBER, description: "Total Sugar in grams" },
          description: { type: Type.STRING, description: "Description in Chinese" }
        },
        required: ["name", "calories", "protein", "fat", "carbs", "fiber", "sugar", "description"],
      }
    }
  });

  const text = response.text;
  if (!text) throw new Error("No response from AI");
  
  try {
    const data = JSON.parse(text);
    return { ...data, isCustom: true, servingSize: "整份 (Total)" };
  } catch (e) {
    console.error("Failed to parse custom dish JSON", e);
    throw new Error("AI response format error");
  }
};

export const generateFoodImage = async (foodName: string): Promise<string | null> => {
  if (!process.env.API_KEY) return null;
  const ai = getAI();

  try {
    const response = await ai.models.generateContent({
      model: 'gemini-2.5-flash-image',
      contents: {
        parts: [
          { text: `Professional food photography of ${foodName}, centered, appetizing, high resolution, studio lighting, isolated on simple background.` }
        ]
      },
      config: {
        imageConfig: {
            aspectRatio: "1:1"
        }
      }
    });

    for (const part of response.candidates?.[0]?.content?.parts || []) {
      if (part.inlineData) {
         return `data:image/png;base64,${part.inlineData.data}`;
      }
    }
  } catch (e) {
    console.error("Image generation failed", e);
    return null;
  }
  return null;
};

export const evaluateDailyIntake = async (logs: FoodLogEntry[], tdee: number): Promise<DailyAnalysis> => {
  if (!process.env.API_KEY) throw new Error("请先登录以使用 AI 功能");
  const ai = getAI();

  const foodSummary = logs.map(l => `${l.name} (${l.calories}kcal, P:${l.protein}g, F:${l.fat}g, C:${l.carbs}g)`).join(", ");
  const totalCalories = logs.reduce((sum, item) => sum + item.calories, 0);

  const prompt = `
    User TDEE: ${tdee} kcal.
    Foods eaten today: ${foodSummary}.
    Total Calories Consumed: ${totalCalories}.
    
    Task: Evaluate this day's eating habits carefully.
    
    Output Requirements:
    1. **Language**: All text fields MUST be in Simplified Chinese.
    2. **Score**: 0-10 (10 being perfect balance and healthy).
    3. **Summary**: A detailed summary in Chinese evaluating the quality of food, macronutrient balance, and satiety (approx 100 words).
    4. **Deductions**: List specific reasons for point deductions in Chinese (e.g., "糖分摄入过高", "缺少蔬菜").
    5. **Suggestions**: List 3 specific, actionable suggestions for tomorrow in Chinese.

    Return JSON.
  `;

  const response = await ai.models.generateContent({
    model: "gemini-2.5-flash",
    contents: prompt,
    config: {
      responseMimeType: "application/json",
      responseSchema: {
        type: Type.OBJECT,
        properties: {
          score: { type: Type.NUMBER },
          isBalanced: { type: Type.BOOLEAN },
          summary: { type: Type.STRING },
          deductions: { type: Type.ARRAY, items: { type: Type.STRING } },
          suggestions: { type: Type.ARRAY, items: { type: Type.STRING } }
        }
      }
    }
  });

  const text = response.text;
  if(!text) throw new Error("No analysis generated");
  
  return JSON.parse(text) as DailyAnalysis;
}
