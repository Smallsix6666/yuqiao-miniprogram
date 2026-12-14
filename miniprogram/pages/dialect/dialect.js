const { synthesizeAndPlay } = require('../utils/audio');

Page({
  data: {
    currentScene: 'canteen',
    voiceTypes: [
      { name: '粤语', value: 'cantonese' },
      { name: '东北话', value: 'northeast' },
      { name: '四川话', value: 'sichuan' },
      { name: '上海话', value: 'shanghai' }
    ],
    selectedVoice: 'cantonese',
    isLoading: false,
    scenes: {
      canteen: [
        { 
          mandarin: '这个窗口排队人少', 
          dialect: '' 
        },
        { 
          mandarin: '麻烦多打一份饭', 
          dialect: '' 
        },
        { 
          mandarin: '这个菜有点辣', 
          dialect: '' 
        }
      ],
      classroom: [
        { 
          mandarin: '这节课点名吗', 
          dialect: '' 
        },
        { 
          mandarin: '借我一支笔', 
          dialect: '' 
        },
        { 
          mandarin: '老师布置的作业是什么', 
          dialect: '' 
        }
      ],
      dorm: [
        { 
          mandarin: '水电费该交了', 
          dialect: '' 
        },
        { 
          mandarin: '一起去图书馆吗', 
          dialect: '' 
        },
        { 
          mandarin: '宿舍Wi-Fi密码改了吗', 
          dialect: '' 
        }
      ]
    },
    currentPhrases: []
  },

  onLoad() {
    this.setData({ 
      currentPhrases: this.data.scenes.canteen 
    });
  },

  changeScene(e) {
    const scene = e.currentTarget.dataset.scene;
    this.setData({
      currentScene: scene,
      currentPhrases: this.data.scenes[scene]
    });
  },

  changeVoiceType(e) {
    this.setData({
      selectedVoice: e.currentTarget.dataset.type
    });
  },

  async convertAndPlay(e) {
    this.setData({ isLoading: true });
    try {
      const index = e.currentTarget.dataset.index;
      const phrases = [...this.data.currentPhrases];
      const { mandarin } = phrases[index];
      const voiceType = this.data.selectedVoice;

      // 根据选中的方言类型生成对应方言文本
      const dialectText = this.generateDialect(mandarin, voiceType);
      phrases[index].dialect = dialectText;
      this.setData({ currentPhrases: phrases });

      await synthesizeAndPlay(dialectText, {
        onError: () => wx.showToast({ title: '播放失败，请重试', icon: 'none' })
      });
    } catch (err) {
      wx.showToast({
        title: err.message || '操作失败',
        icon: 'none',
        duration: 3000
      });
    } finally {
      this.setData({ isLoading: false });
    }
  },

  // 根据方言类型和普通话生成对应方言文本
  generateDialect(mandarin, type) {
    const dialectMap = {
      cantonese: {
        '这个窗口排队人少': '呢个窗口排队人少',
        '麻烦多打一份饭': '唔该多打一份饭',
        '这个菜有点辣': '呢个餸有啲辣',
        '这节课点名吗': '呢节课点名咩',
        '借我一支笔': '借支笔俾我',
        '老师布置的作业是什么': '老师布置嘅作业系咩',
        '水电费该交了': '水电费要交啦',
        '一起去图书馆吗': '一齐去图书馆啦',
        '宿舍Wi-Fi密码改了吗': '宿舍Wi-Fi密码改咗未'
      },
      northeast: {
        '这个窗口排队人少': '这旮沓窗口排队人少',
        '麻烦多打一份饭': '劳驾多打一份饭',
        '这个菜有点辣': '这菜贼拉辣',
        '这节课点名吗': '这堂课点名不',
        '借我一支笔': '借我根笔呗',
        '老师布置的作业是什么': '老师留的作业是啥',
        '水电费该交了': '水电费该给了',
        '一起去图书馆吗': '一块儿去图书馆不',
        '宿舍Wi-Fi密码改了吗': '寝室Wi-Fi密码换没'
      },
      sichuan: {
        '这个窗口排队人少': '这个窗口排队人少',
        '麻烦多打一份饭': '麻烦多打一份饭',
        '这个菜有点辣': '这个菜有点辣',
        '这节课点名吗': '这节课点名不',
        '借我一支笔': '借我支笔嘛',
        '老师布置的作业是什么': '老师布置的作业是啥子',
        '水电费该交了': '水电费要交了哦',
        '一起去图书馆吗': '一起去图书馆不',
        '宿舍Wi-Fi密码改了吗': '宿舍Wi-Fi密码改了没得'
      },
      shanghai: {
        '这个窗口排队人少': '个只窗口排队人少',
        '麻烦多打一份饭': '麻烦多打一份饭',
        '这个菜有点辣': '个只菜有点辣',
        '这节课点名吗': '格堂课点名伐',
        '借我一支笔': '借我一支笔',
        '老师布置的作业是什么': '老师布置的作业是啥',
        '水电费该交了': '水电费要交了',
        '一起去图书馆吗': '一道去图书馆伐',
        '宿舍Wi-Fi密码改了吗': '宿舍Wi-Fi密码改了伐'
      }
    };
    return dialectMap[type][mandarin] || mandarin;
  },

  // 转换为阿里云语音编码
  getVoiceCode(type) {
    const codeMap = {
      cantonese: 'cantonese',
      northeast: 'shenyang',
      sichuan: 'chengdu',
      shanghai: 'shanghai'
    };
    return codeMap[type] || 'cantonese';
  },

  customConvert() {
    // 自定义文本转换功能（可根据需求实现跳转或弹窗）
    wx.showModal({
      title: '自定义转换',
      content: '请输入需要转换的文本',
      editable: true,
      success: (res) => {
        if (res.confirm && res.content) {
          // 处理自定义文本转换逻辑
          this.handleCustomText(res.content);
        }
      }
    });
  },

  async handleCustomText(text) {
    // 自定义文本处理逻辑
    wx.showLoading({ title: '处理中...' });
    try {
      // 这里可以实现与之前类似的转换和播放逻辑
      const voiceType = this.data.selectedVoice;
      const dialectText = this.generateCustomDialect(text, voiceType);
      
      await synthesizeAndPlay(dialectText);
      wx.showToast({ title: `已转换: ${dialectText}`, icon: 'none' });
    } catch (err) {
      wx.showToast({ title: '处理失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  generateCustomDialect(text, type) {
    // 简单的自定义文本转换示例
    // 实际应用中可能需要更复杂的处理或API调用
    switch(type) {
      case 'cantonese':
        return text + '（粤语转换）';
      case 'northeast':
        return text + '（东北话转换）';
      case 'sichuan':
        return text + '（四川话转换）';
      case 'shanghai':
        return text + '（上海话转换）';
      default:
        return text;
    }
  }
});
