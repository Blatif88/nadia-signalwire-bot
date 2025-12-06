const express = require('express');
const bodyParser = require('body-parser');
const { SignalWireML } = require('@signalwire/compatibility-api');
const fetch = require('node-fetch');

const app = express();
app.use(bodyParser.urlencoded({ extended: false }));
app.use(bodyParser.json());

// ========== CONFIGURATION ==========
const CONFIG = {
  AGENT_PHONE: process.env.AGENT_PHONE || '+13252558200',
  COMPANY_NAME: 'The Billing Advisors',
  GEMINI_API_KEY: process.env.GEMINI_API_KEY,
  SHEET_WEBHOOK: process.env.SHEET_WEBHOOK
};

// ========== GEMINI TTS ==========
async function generateNadiaVoice(text) {
  if (!CONFIG.GEMINI_API_KEY) return null;
  
  try {
    const response = await fetch(
      `https://generativelanguage.googleapis.com/v1beta/models/gemini-1.5-flash:generateContent?key=${CONFIG.GEMINI_API_KEY}`,
      {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({
          contents: [{
            parts: [{
              text: `Generate professional female voice for medical billing sales call: "${text}" Speak naturally, friendly but professional.`
            }]
          }]
        })
      }
    );
    
    const data = await response.json();
    // Gemini returns base64 audio
    if (data.candidates?.[0]?.content?.parts?.[0]?.inlineData?.data) {
      return `data:audio/mp3;base64,${data.candidates[0].content.parts[0].inlineData.data}`;
    }
  } catch (error) {
    console.log('Gemini TTS fallback to built-in voice');
  }
  return null;
}

// ========== MAIN CALL HANDLER ==========
app.post('/incoming-call', async (req, res) => {
  console.log('📞 Incoming call received');
  
  const response = new SignalWireML.VoiceResponse();
  
  // Initial greeting
  const greeting = "Hello, this is Nadia from The Billing Advisors medical billing company. I need to speak with the office manager or practice administrator regarding your revenue cycle optimization. Is now a good time?";
  
  // Use Gemini TTS if available
  const audioUrl = await generateNadiaVoice(greeting);
  
  if (audioUrl) {
    response.play({ url: audioUrl });
    console.log('🔊 Using Gemini TTS');
  } else {
    response.say({ voice: 'female' }, greeting);
    console.log('🔊 Using built-in TTS');
  }
  
  // Gather response
  response.gather({
    input: ['speech'],
    action: '/gatekeeper-response',
    timeout: 5,
    speechTimeout: 'auto'
  });
  
  res.type('text/xml');
  res.send(response.toString());
});

// ========== GATEKEEPER RESPONSE ==========
app.post('/gatekeeper-response', async (req, res) => {
  const speechResult = req.body.SpeechResult || '';
  console.log('Gatekeeper response:', speechResult);
  
  const response = new SignalWireML.VoiceResponse();
  
  if (speechResult.toLowerCase().includes('yes') || 
      speechResult.toLowerCase().includes('sure') || 
      speechResult.toLowerCase().includes('okay')) {
    
    const text = "Thank you. Let me speak with them about reducing claim denials and improving collections by 15-25%.";
    const audioUrl = await generateNadiaVoice(text);
    
    if (audioUrl) {
      response.play({ url: audioUrl });
    } else {
      response.say({ voice: 'female' }, text);
    }
    
    response.redirect('/decision-maker');
    
  } else {
    // Gatekeeper said no
    const text = "I understand. May I have your contact information so our specialist can call at a better time?";
    const audioUrl = await generateNadiaVoice(text);
    
    if (audioUrl) {
      response.play({ url: audioUrl });
    } else {
      response.say({ voice: 'female' }, text);
    }
    
    response.gather({
      input: ['speech'],
      action: '/capture-callback',
      timeout: 8
    });
  }
  
  res.type('text/xml');
  res.send(response.toString());
});

// ========== DECISION MAKER CONVERSATION ==========
app.post('/decision-maker', async (req, res) => {
  const response = new SignalWireML.VoiceResponse();
  
  const text = "Hello, I'm Nadia from The Billing Advisors. We specialize in increasing revenue for medical practices by 15-25% through optimized billing. Do you handle the medical billing for your practice?";
  
  const audioUrl = await generateNadiaVoice(text);
  if (audioUrl) {
    response.play({ url: audioUrl });
  } else {
    response.say({ voice: 'female' }, text);
  }
  
  response.gather({
    input: ['speech'],
    action: '/qualify-lead?step=0',
    timeout: 6
  });
  
  res.type('text/xml');
  res.send(response.toString());
});

// ========== QUALIFICATION QUESTIONS ==========
const QUALIFICATION_QUESTIONS = [
  "What's the full name of your practice?",
  "Which state are you located in?",
  "How many providers are in your practice?",
  "What's your primary medical specialty?",
  "Is this a running practice or newly established?",
  "Are you credentialed with payers or need credentialing?",
  "Which billing software or EHR are you using?",
  "What's your average monthly claims volume?",
  "What's your average monthly collection amount?",
  "Could I have your email and phone number for the agreement?"
];

// ========== QUALIFICATION HANDLER ==========
app.post('/qualify-lead', async (req, res) => {
  const speechResult = req.body.SpeechResult || '';
  const step = parseInt(req.query.step) || 0;
  
  console.log(`Step ${step} response:`, speechResult);
  
  const response = new SignalWireML.VoiceResponse();
  
  // Store answer (in production, use database)
  const answers = req.session?.answers || [];
  answers[step] = speechResult;
  
  if (step === 0 && (speechResult.toLowerCase().includes('yes') || 
                     speechResult.toLowerCase().includes('handle') || 
                     speechResult.toLowerCase().includes('manage'))) {
    
    // Start qualification
    const text = QUALIFICATION_QUESTIONS[0];
    const audioUrl = await generateNadiaVoice(text);
    
    if (audioUrl) {
      response.play({ url: audioUrl });
    } else {
      response.say({ voice: 'female' }, text);
    }
    
    response.gather({
      input: ['speech'],
      action: '/qualification-step?step=1',
      timeout: 8
    });
    
  } else if (step === 0) {
    // Not interested
    const text = "Thank you for your time. Have a great day.";
    const audioUrl = await generateNadiaVoice(text);
    
    if (audioUrl) {
      response.play({ url: audioUrl });
    } else {
      response.say({ voice: 'female' }, text);
    }
    
    response.hangup();
    
  } else {
    // Continue qualification
    response.redirect(`/qualification-step?step=${step}`);
  }
  
  res.type('text/xml');
  res.send(response.toString());
});

// ========== QUALIFICATION STEP HANDLER ==========
app.post('/qualification-step', async (req, res) => {
  const step = parseInt(req.query.step) || 1;
  const speechResult = req.body.SpeechResult || '';
  
  console.log(`Qualification step ${step}:`, speechResult);
  
  const response = new SignalWireML.VoiceResponse();
  
  // Store answer
  if (speechResult) {
    // Here you would save to database
    console.log(`Answer ${step-1}: ${speechResult}`);
  }
  
  if (step <= QUALIFICATION_QUESTIONS.length) {
    // Ask next question
    const text = QUALIFICATION_QUESTIONS[step-1];
    const audioUrl = await generateNadiaVoice(text);
    
    if (audioUrl) {
      response.play({ url: audioUrl });
    } else {
      response.say({ voice: 'female' }, text);
    }
    
    if (step < QUALIFICATION_QUESTIONS.length) {
      response.gather({
        input: ['speech'],
        action: `/qualification-step?step=${step + 1}`,
        timeout: 8
      });
    } else {
      // Last question - then transfer
      response.gather({
        input: ['speech'],
        action: '/complete-qualification',
        timeout: 10
      });
    }
    
  } else {
    // All questions answered
    const text = "Perfect! I have all the information. Let me connect you with our specialist who will prepare your agreement.";
    
    const audioUrl = await generateNadiaVoice(text);
    if (audioUrl) {
      response.play({ url: audioUrl });
    } else {
      response.say({ voice: 'female' }, text);
    }
    
    // Transfer to human agent
    response.dial({
      action: '/transfer-complete',
      callerId: CONFIG.AGENT_PHONE
    }, CONFIG.AGENT_PHONE);
  }
  
  res.type('text/xml');
  res.send(response.toString());
});

// ========== SAVE LEAD TO GOOGLE SHEETS ==========
app.post('/save-lead', async (req, res) => {
  try {
    const leadData = req.body;
    
    // Send to Google Sheets
    const sheetResponse = await fetch(CONFIG.SHEET_WEBHOOK, {
      method: 'POST',
      headers: { 'Content-Type': 'application/json' },
      body: JSON.stringify(leadData)
    });
    
    const result = await sheetResponse.json();
    res.json({ success: true, data: result });
    
  } catch (error) {
    console.error('Save lead error:', error);
    res.status(500).json({ success: false, error: error.message });
  }
});

// ========== DASHBOARD ==========
app.get('/', (req, res) => {
  res.send(`
    <!DOCTYPE html>
    <html>
    <head>
      <title>The Billing Advisors - Nadia AI Bot</title>
      <style>
        body { font-family: Arial, sans-serif; max-width: 800px; margin: 40px auto; padding: 20px; }
        .header { background: #2c3e50; color: white; padding: 20px; border-radius: 10px; }
        .status { background: #27ae60; color: white; padding: 10px; border-radius: 5px; display: inline-block; }
        .webhook { background: #f8f9fa; padding: 15px; border-radius: 5px; font-family: monospace; }
      </style>
    </head>
    <body>
      <div class="header">
        <h1>🤖 The Billing Advisors - Nadia AI Bot</h1>
        <p>SignalWire Cold Calling System</p>
        <span class="status">🟢 SYSTEM ONLINE</span>
      </div>
      
      <h2>📞 Webhook URL for SignalWire</h2>
      <div class="webhook">
        ${req.protocol}://${req.get('host')}/incoming-call
      </div>
      <p>Copy this URL and paste in SignalWire phone number settings.</p>
      
      <h2>📊 Quick Stats</h2>
      <ul>
        <li>Agent Phone: ${CONFIG.AGENT_PHONE}</li>
        <li>AI Voice: Gemini TTS ${CONFIG.GEMINI_API_KEY ? '✅ Active' : '❌ Not configured'}</li>
        <li>Google Sheets: ${CONFIG.SHEET_WEBHOOK ? '✅ Connected' : '❌ Not connected'}</li>
      </ul>
      
      <h2>🔧 Test Call</h2>
      <p>Call your SignalWire number: <strong>${CONFIG.AGENT_PHONE}</strong></p>
      
      <h2>📁 Project Structure</h2>
      <pre>
        /incoming-call      → Main call handler
        /gatekeeper-response → Gatekeeper logic
        /decision-maker     → Decision maker conversation
        /qualify-lead       → Qualification start
        /qualification-step → Qualification questions
        /save-lead          → Save to Google Sheets
      </pre>
    </body>
    </html>
  `);
});

// ========== START SERVER ==========
const PORT = process.env.PORT || 3000;
app.listen(PORT, () => {
  console.log(`🚀 Nadia AI Bot running on port ${PORT}`);
  console.log(`🌐 Dashboard: http://localhost:${PORT}`);
  console.log(`📞 SignalWire Webhook: http://localhost:${PORT}/incoming-call`);
});