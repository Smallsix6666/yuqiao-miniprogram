const cloud = require('wx-server-sdk');
const mapping = require('./mapping.json');

cloud.init({ env: cloud.DYNAMIC_CURRENT_ENV });

const db = cloud.database();

exports.main = async (event = {}) => {
  if (event.confirm !== 'UPDATE_100_IMAGES') {
    return {
      ok: false,
      message: '安全校验未通过，请使用 {"confirm":"UPDATE_100_IMAGES"} 运行。',
      planned: mapping.length,
    };
  }

  let updated = 0;
  let unchanged = 0;
  const missing = [];
  const failed = [];

  for (let start = 0; start < mapping.length; start += 20) {
    const chunk = mapping.slice(start, start + 20);
    const results = await Promise.all(chunk.map(async (item) => {
      try {
        const result = await db.collection('vocabulary').doc(item._id).update({
          data: { imageFileID: item.imageFileID },
        });
        const count = result.stats ? result.stats.updated : 0;
        if (count > 0) return { item, count };
        try {
          const existing = await db.collection('vocabulary').doc(item._id).get();
          return {
            item,
            count: 0,
            unchanged: existing.data && existing.data.imageFileID === item.imageFileID,
          };
        } catch (error) {
          const matched = await db.collection('vocabulary').where({ word: item.word }).limit(20).get();
          const records = matched.data || [];
          if (!records.length) return { item, count: 0, missing: true };
          let fallbackUpdated = 0;
          let fallbackUnchanged = 0;
          for (const record of records) {
            if (record.imageFileID === item.imageFileID) {
              fallbackUnchanged++;
              continue;
            }
            const fallbackResult = await db.collection('vocabulary').doc(record._id).update({
              data: { imageFileID: item.imageFileID },
            });
            fallbackUpdated += fallbackResult.stats ? fallbackResult.stats.updated : 0;
          }
          return {
            item,
            count: fallbackUpdated,
            unchanged: fallbackUpdated === 0 && fallbackUnchanged === records.length,
          };
        }
      } catch (error) {
        return { item, error: error.message || String(error) };
      }
    }));

    results.forEach(({ item, count, unchanged: isUnchanged, missing: isMissing, error }) => {
      if (error) failed.push({ _id: item._id, word: item.word, error });
      else if (count > 0) updated += count;
      else if (isUnchanged) unchanged++;
      else if (isMissing) missing.push({ _id: item._id, word: item.word });
      else failed.push({ _id: item._id, word: item.word, error: '记录未更新且状态未知' });
    });
  }

  return {
    ok: failed.length === 0 && missing.length === 0,
    total: mapping.length,
    updated,
    unchanged,
    missing,
    failed,
  };
};
