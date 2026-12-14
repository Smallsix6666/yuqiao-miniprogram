// 云函数入口文件
const cloud = require('wx-server-sdk');

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
});

const db = cloud.database();

// 云函数入口函数
exports.main = async (event, context) => {
  const wxContext = cloud.getWXContext();
  const openid = wxContext.OPENID;
  const incomingItems = event.batchType && Array.isArray(event.completedItems)
    ? event.completedItems
    : [event];
  const completedItems = incomingItems
    .filter(item => item && item.questionId && item.status === 'completed')
    .map(item => ({
      questionId: String(item.questionId),
      questionType: item.questionType === 'sentence' ? 'sentence' : 'vocabulary',
      level: item.level || event.level || '',
      score: Number(item.score || 0)
    }));

  if (!completedItems.length) {
    return {
      success: true,
      ignored: true,
      message: '只有评分完成的题目才计入训练进度'
    };
  }

  try {
    // 查询用户进度记录
    const userProgressCollection = db.collection('user_progress');
    const userRecord = await userProgressCollection.where({
      _openid: openid
    }).get();

    if (userRecord.data.length === 0) {
      const uniqueItems = completedItems.filter((item, index, list) =>
        list.findIndex(candidate => candidate.questionId === item.questionId) === index
      );
      const questionIds = uniqueItems.map(item => item.questionId);
      const sentenceCount = uniqueItems.filter(item => item.questionType === 'sentence').length;
      const normalCount = uniqueItems.length - sentenceCount;
      // 如果没有记录，创建新记录
      await userProgressCollection.add({
        data: {
          _openid: openid,
          completedCount: uniqueItems.length,
          completedQuestionIds: questionIds,
          completedItems: uniqueItems,
          sentenceCount,
          normalCount,
          createdAt: db.serverDate(),
          updatedAt: db.serverDate()
        }
      });
      return {
        success: true,
        completedCount: uniqueItems.length,
        addedCount: uniqueItems.length,
        isNewQuestion: true
      };
    } else {
      // 如果有记录，检查题目是否已完成
      const currentRecord = userRecord.data[0];
      const completedQuestionIds = (currentRecord.completedQuestionIds || []).map(id => String(id));
      const existingIds = new Set(completedQuestionIds);
      const uniqueItems = completedItems.filter((item, index, list) =>
        !existingIds.has(item.questionId) &&
        list.findIndex(candidate => candidate.questionId === item.questionId) === index
      );

      // 重复练习保留最新评分，但不重复增加完成数量
      if (!uniqueItems.length) {
        return {
          success: true,
          completedCount: Number(currentRecord.completedCount || completedQuestionIds.length),
          addedCount: 0,
          isNewQuestion: false
        };
      }

      // 如果是新题目，更新计数和已完成题目列表
      const newCount = Math.max(Number(currentRecord.completedCount || 0), completedQuestionIds.length) + uniqueItems.length;
      const addedSentences = uniqueItems.filter(item => item.questionType === 'sentence').length;
      const addedVocabulary = uniqueItems.length - addedSentences;
      const newSentenceCount = Number(currentRecord.sentenceCount || 0) + addedSentences;
      const newNormalCount = Number(currentRecord.normalCount || 0) + addedVocabulary;
      const newQuestionIds = completedQuestionIds.concat(uniqueItems.map(item => item.questionId));
      
      await userProgressCollection.doc(currentRecord._id).update({
        data: {
          completedCount: newCount,
          completedQuestionIds: newQuestionIds,
          completedItems: (currentRecord.completedItems || []).concat(uniqueItems),
          sentenceCount: newSentenceCount,
          normalCount: newNormalCount,
          updatedAt: db.serverDate()
        }
      });
      
      return {
        success: true,
        completedCount: newCount,
        addedCount: uniqueItems.length,
        isNewQuestion: true
      };
    }
  } catch (err) {
    console.error(err);
    return {
      success: false,
      error: err
    };
  }
};
