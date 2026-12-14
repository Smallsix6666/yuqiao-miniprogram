function saveLatestReport(items) {
  if (!Array.isArray(items)) return null;
  const valid = items.filter(item => Number(item.score) > 0);
  if (!valid.length) return null;
  const average = key => Math.round(valid.reduce((sum, item) => {
    const dimensions = item.dimensionScores || {};
    return sum + Number(dimensions[key] || item.score || 0);
  }, 0) / valid.length);
  const report = {
    averageScore: Math.round(valid.reduce((sum, item) => sum + Number(item.score), 0) / valid.length),
    completedCount: valid.length,
    totalItems: items.length,
    scores: {
      fluency: average('fluency'),
      accuracy: average('accuracy'),
      comprehension: average('comprehension'),
      vocabulary: average('vocabulary'),
      sentenceComplexity: average('complexity')
    },
    createdAt: Date.now()
  };
  wx.setStorageSync('latestReport', report);
  return report;
}

module.exports = { saveLatestReport };
