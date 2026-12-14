// 云函数入口文件
const cloud = require('wx-server-sdk')

cloud.init({
  env: cloud.DYNAMIC_CURRENT_ENV
})

const db = cloud.database()

// 云函数入口函数
exports.main = async (event, context) => {
  const { level } = event // level可以是'beginner'或'intermediate'
  
  try {
    let vocabularyQuery = {}
    let sentenceQuery = {}

    if (level === 'beginner') {
      // 初级测试只从初级内容中抽取
      vocabularyQuery = { level: '初级' }
      sentenceQuery = { level: '简单' }
    } else if (level === 'intermediate') {
      // 中级测试从初级和中级内容中抽取
      vocabularyQuery = {
        level: cloud.database().command.in(['初级', '中级'])
      }
      sentenceQuery = {
        level: cloud.database().command.in(['简单', '较简单', '中等'])
      }
    }

    // 从词汇集合中随机抽取10个词汇题目
    const vocabularyRes = await db.collection('vocabulary')
      .where(vocabularyQuery)
      .get()

    // 从句子集合中随机抽取10个句子题目
    const sentenceRes = await db.collection('sentence')
      .where(sentenceQuery)
      .get()

    // 随机抽取指定数量的题目
    const shuffleArray = (array) => {
      for (let i = array.length - 1; i > 0; i--) {
        const j = Math.floor(Math.random() * (i + 1));
        [array[i], array[j]] = [array[j], array[i]];
      }
      return array;
    }

    const selectedVocabulary = shuffleArray(vocabularyRes.data).slice(0, 10)
    const selectedSentences = shuffleArray(sentenceRes.data).slice(0, 10)

    // 合并词汇和句子题目，并添加题目类型标记
    const questions = [
      ...selectedVocabulary.map(item => ({ ...item, type: 'vocabulary' })),
      ...selectedSentences.map(item => ({ ...item, type: 'sentence' }))
    ]

    return {
      success: true,
      questions: questions
    }

  } catch (err) {
    console.error('获取题目失败：', err)
    return {
      success: false,
      error: err.message
    }
  }
}
