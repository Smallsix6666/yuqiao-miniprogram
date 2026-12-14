const STAGE_RULES = {
  '初级训练': { vocabulary: ['初级'], sentence: ['简单'] },
  '中级训练': { vocabulary: ['中级'], sentence: ['较简单', '中等'] },
  '高级训练': { vocabulary: ['高级'], sentence: ['较难', '困难'] }
};

async function fetchQuestionIds(collectionName, levels) {
  const db = wx.cloud.database();
  const collection = db.collection(collectionName);
  const createQuery = () => levels && levels.length
    ? collection.where({ level: db.command.in(levels) })
    : collection;
  const countResult = await createQuery().count();
  const tasks = [];
  for (let offset = 0; offset < Number(countResult.total || 0); offset += 20) {
    tasks.push(createQuery().field({ _id: true }).skip(offset).limit(20).get());
  }
  if (!tasks.length) return [];
  const results = await Promise.all(tasks);
  return results.reduce((ids, result) => ids.concat((result.data || []).map(item => String(item._id))), []);
}

async function getLocalProgress(stageName, fallbackCompleted = 0, openid = '') {
  const db = wx.cloud.database();
  const rule = STAGE_RULES[stageName];
  const [vocabularyIds, sentenceIds, progressResult] = await Promise.all([
    fetchQuestionIds('vocabulary', rule && rule.vocabulary),
    fetchQuestionIds('sentence', rule && rule.sentence),
    openid
      ? db.collection('user_progress').where({ _openid: openid }).limit(1).get().catch(() => ({ data: [] }))
      : Promise.resolve({ data: [] })
  ]);
  const questionIds = Array.from(new Set(vocabularyIds.concat(sentenceIds)));
  const record = (progressResult.data || [])[0] || {};
  const savedIds = new Set((record.completedQuestionIds || []).map(id => String(id)));
  const completed = savedIds.size
    ? questionIds.filter(id => savedIds.has(id)).length
    : Math.min(questionIds.length, Number(fallbackCompleted || 0));
  const total = questionIds.length;
  return {
    completed,
    total,
    percentage: total ? Math.min(100, Math.round(completed / total * 100)) : 0
  };
}

module.exports = { getLocalProgress };
