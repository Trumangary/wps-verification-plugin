'use strict';
/**
 * docx-parser.js
 * 直接解压并解析 .docx 的 word/document.xml，提取纯文本及字符位置映射。
 *
 * 设计要点：
 *  - WPS/Word 的正文位置（Range.Start）是对「可见字符」连续计数，段落标记占 1 位。
 *  - 这里把每个 <w:p> 视为一段，段内 <w:t> 文本按字符累加，段末补一个段落符 \n（占位，计 1 位）。
 *  - 忽略 mso-list:Ignore 的自动编号文本（编号由渲染生成，不在 w:t 中）。
 *  - 制表符 <w:tab/>、软换行 <w:br/>、分页符按 1 位占位，保持与 WPS 位置接近。
 *
 * 输出：
 *  {
 *    fullText,            // 拼接全文（段间 \n）
 *    paragraphs: [{ index, text, start, end }],  // start/end 为 fullText 中偏移
 *    charMap: [ { ch, paraIndex, paraOffset } ]  // 每个字符的位置元数据
 *  }
 */

const JSZip = require('jszip');
const { XMLParser } = require('fast-xml-parser');

const W = 'w:';

function stripNamespace(node) {
  const out = {};
  if (!node || typeof node !== 'object') return out;
  for (const key of Object.keys(node)) {
    const short = key.startsWith(W) ? key.slice(W.length) : key;
    out[short] = node[key];
  }
  return out;
}

/**
 * 从单个段落 XML 对象中提取「可见字符序列」，保留 tab/br 的占位。
 * 每个元素形如 { ch, kind }  kind: 'text' | 'tab' | 'br'
 */
function walkParagraphRuns(para) {
  const chars = [];
  const content = para['w:p'] ? null : para;

  // 段落内容可能在 p.r（runs）、p.hyperlink（超链接内的 runs）、p.smartTag 等。
  // 用一个通用递归收集器按文档顺序抓取 w:t / w:tab / w:br / w:cr。
  function recurse(node) {
    if (Array.isArray(node)) {
      for (const n of node) recurse(n);
      return;
    }
    if (!node || typeof node !== 'object') return;

    for (const key of Object.keys(node)) {
      const short = key.startsWith(W) ? key.slice(W.length) : key;
      const val = node[key];

      if (short === 't') {
        // w:t 文本节点，可能是字符串，也可能是带 #text 的对象
        let text = '';
        if (typeof val === 'string' || typeof val === 'number') text = String(val);
        else if (val && typeof val === 'object') text = val['#text'] != null ? String(val['#text']) : '';
        // 保留 XML 空格：xml:space="preserve" 时 fast-xml-parser 默认已保留；
        // 这里额外处理首尾空格被 trim 的情况由 parser 配置 processContent 保证。
        for (const ch of text) chars.push({ ch, kind: 'text' });
      } else if (short === 'tab') {
        chars.push({ ch: '\t', kind: 'tab' });
      } else if (short === 'br' || short === 'cr') {
        chars.push({ ch: '\n', kind: 'br' });
      } else if (short === 'instrText' || short === 'delText') {
        // 域代码、修订删除文本不计入可见文本，跳过
        continue;
      } else if (typeof val === 'object') {
        recurse(val);
      }
    }
  }
  recurse(content);
  return chars;
}

/**
 * 解析 .docx 文件 Buffer
 * @param {Buffer} fileBuffer
 * @returns {Promise<object>}
 */
async function parseDocx(fileBuffer) {
  const zip = await JSZip.loadAsync(fileBuffer);
  const docEntry = zip.file('word/document.xml');
  if (!docEntry) throw new Error('docx 缺少 word/document.xml');

  const xml = await docEntry.async('string');

  // 用正则取出 <w:body> 内的顶层 <w:p>，保留顺序；表格内段落也会被 regex 抓到（按文档顺序）。
  // 相比全量 DOM 解析，这种方式对超长文档更省内存，且天然保持顺序。
  const bodyMatch = xml.match(/<w:body\b[^>]*>([\s\S]*?)<\/w:body>/);
  const bodyXml = bodyMatch ? bodyMatch[1] : xml;

  const parser = new XMLParser({
    ignoreAttributes: false,
    attributeNamePrefix: '@_',
    processContent: (content) => content, // 保留空格
    trimValues: false,
  });

  const paragraphXmls = bodyXml.match(/<w:p\b[^>]*>[\s\S]*?<\/w:p>/g) || [];

  const paragraphs = [];
  const charMap = [];
  let fullText = '';

  paragraphXmls.forEach((pxml, idx) => {
    let paraObj;
    try {
      const parsed = parser.parse(pxml);
      paraObj = parsed['w:p'] || parsed.p || parsed;
    } catch (e) {
      paraObj = {};
    }

    const chars = walkParagraphRuns(paraObj);
    const paraStart = fullText.length;
    let paraText = '';

    for (const c of chars) {
      charMap.push({ ch: c.ch, kind: c.kind, paraIndex: idx, paraOffset: paraText.length });
      paraText += c.ch;
      fullText += c.ch;
    }

    // 段落标记占位（不计入 paraText，但计入 fullText 位置），与 WPS Range 计数对齐
    charMap.push({ ch: '\n', kind: 'para', paraIndex: idx, paraOffset: paraText.length });
    fullText += '\n';

    paragraphs.push({
      index: idx,
      text: paraText,
      start: paraStart,
      end: fullText.length, // 含段末占位符
      contentEnd: paraStart + paraText.length, // 不含段末占位符
    });
  });

  return { fullText, paragraphs, charMap };
}

/** 根据 fullText 中的偏移定位所属段落 */
function locateParagraph(parsed, position) {
  for (const p of parsed.paragraphs) {
    if (position >= p.start && position < p.end) return p;
  }
  return parsed.paragraphs[parsed.paragraphs.length - 1] || null;
}

module.exports = { parseDocx, locateParagraph, walkParagraphRuns };
