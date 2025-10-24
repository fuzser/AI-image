const express = require('express');
const fs = require('fs');
const multer = require('multer');
const cors = require('cors');
const path = require('path');
const fetch = (...args) => import('node-fetch').then(({default: fetch}) => fetch(...args));

const app = express();

// ==============================
// 中间件
app.use(cors());
// 提升 body-parser 限制，支持大文件 Base64（例如 4K 图）
app.use(express.json({ limit: '500mb' }));
app.use(express.urlencoded({ limit: '500mb', extended: true }));

// 上传目录
const uploadDir = path.join(__dirname, 'uploads');
if (!fs.existsSync(uploadDir)) fs.mkdirSync(uploadDir);
app.use('/uploads', express.static(uploadDir));

// Multer 配置
const upload = multer({
  dest: uploadDir,
  limits: { fileSize: 200 * 1024 * 1024 } // 单张最大 200MB
});

// API Key 文件
const API_KEY_FILE = path.join(__dirname, 'apikey.json');
function getApiKey() {
  if (fs.existsSync(API_KEY_FILE)) {
    const data = fs.readFileSync(API_KEY_FILE, 'utf-8');
    return JSON.parse(data).apiKey;
  }
  return '';
}
function saveApiKey(apiKey) {
  fs.writeFileSync(API_KEY_FILE, JSON.stringify({ apiKey }));
}

// ==============================
// 路由
// ==============================

// 保存 API Key
app.post('/save-api-key', (req, res) => {
  const { apiKey } = req.body;
  if (!apiKey) return res.status(400).json({ error: 'API Key 不能为空' });
  saveApiKey(apiKey);
  res.json({ success: true });
});

// 上传图片并返回 Base64
app.post('/upload', upload.array('images', 10), (req, res) => {
  console.log('收到上传请求:', req.files);
  const files = req.files.map(f => {
    const base64 = fs.readFileSync(f.path, { encoding: 'base64' });
    // 返回 data URI 格式
    const dataUri = `data:${f.mimetype};base64,${base64}`;
    return {
      url: `http://localhost:3000/uploads/${f.filename}`, // 预览用
      base64: dataUri
    };
  });
  res.json({ files });
});

// SeeDream 4.0 图生图（火山引擎方式）
app.post('/generate', async (req, res) => {
  const { prompt, size = 'square_hd', image_urls = [] } = req.body;
  const apiKey = getApiKey();
  
  if (!apiKey) {
    return res.status(400).json({ error: '未设置 API Key' });
  }
  
  if (!prompt) {
    return res.status(400).json({ error: 'Prompt 不能为空' });
  }

  try {
    // 火山引擎 Seedream 4.0 API 参数
    const payload = {
      model: 'doubao-seedream-4-0-250828',  // Seedream 4.0 模型标识
      prompt: prompt,
      size: size,  // 支持: 1024x1024, 1024x1792, 1792x1024, 2K, 4K 等
      response_format: 'url',  // 返回图片 URL
      watermark: false  // 是否添加水印
    };

    // 如果有参考图片,添加 image 参数（注意：是 image 不是 image_urls）
    // Seedream 4.0 图生图只支持单张图片
    if (image_urls && image_urls.length > 0) {
      // 取第一张图片作为参考
      const firstImage = image_urls[0];
      
      // 火山引擎需要完整的 data URI 格式，不能只是纯 base64
      if (firstImage.startsWith('data:')) {
        payload.image = firstImage;  // 保留完整的 data:image/jpeg;base64,xxx
      } else if (firstImage.startsWith('http')) {
        payload.image = firstImage;  // 如果是 URL 也直接传
      } else {
        // 如果是纯 base64，需要添加前缀
        payload.image = `data:image/jpeg;base64,${firstImage}`;
      }
      console.log('使用参考图片进行图生图，格式:', firstImage.substring(0, 30) + '...');
    }

    console.log('调用 Seedream 4.0 参数:', {
      ...payload,
      image_urls: image_urls.length > 0 ? `[${image_urls.length} 张图片(base64已省略)]` : undefined
    });

    // 火山引擎图片生成 API endpoint
    const response = await fetch('https://ark.cn-beijing.volces.com/api/v3/images/generations', {
      method: 'POST',
      headers: {
        'Authorization': `Bearer ${apiKey}`,
        'Content-Type': 'application/json'
      },
      body: JSON.stringify(payload)
    });

    console.log('HTTP status:', response.status);
    const text = await response.text();
    console.log('API 原始返回:', text.substring(0, 500));

    if (!response.ok) {
      return res.status(response.status).json({ 
        error: 'Seedream API 调用失败', 
        status: response.status,
        details: text 
      });
    }

    if (!text) {
      return res.status(500).json({ error: 'Seedream API 返回空内容' });
    }

    try {
      const data = JSON.parse(text);
      
      // 火山引擎返回格式: { data: [{ url: "...", ... }] }
      if (data.data && Array.isArray(data.data)) {
        res.json({ data: data.data });
      } else {
        // 兼容其他可能的返回格式
        res.json(data);
      }
      
    } catch (err) {
      console.error('JSON 解析失败:', err);
      res.status(500).json({ 
        error: 'Seedream API 返回格式异常', 
        details: text.substring(0, 1000) 
      });
    }

  } catch (err) {
    console.error('生成图片异常:', err);
    res.status(500).json({ 
      error: '生成图片失败', 
      details: err.message 
    });
  }
});

// ==============================
// 启动服务
const PORT = 3000;
app.listen(PORT, () => console.log(`✅ Server running at http://localhost:${PORT}`));