// ai.js
const app = getApp();
const { synthesizeAndPlay } = require('../utils/audio');

Page({
  data: {
    aiAvatar: "/images/logo.png",
    userAvatar: "",
    messages: [],
    inputText: "",
    isSendButtonDisabled: true,
    isLoading: false,
    showToast: false,
    toastText: "",
    scrollTop: 0,
    isRecording: false,
    recorderManager: null,
    innerAudioContext: null,
    playingAudioId: null,
    // 对话上下文
    conversationHistory: [
      {
        role: "system",
        content: "你是一个友好的AI助手，请用自然、亲切的语气与用户对话。回答要简洁明了，富有帮助性。"
      }
    ]
  },

  async onLoad() {
    const loggedIn = await app.ensureSession();
    if (!loggedIn) {
      wx.navigateTo({ url: '/pages/login/login?targetPage=%2Fpages%2Fai%2Fai' });
      return;
    }
    this.syncUserAvatar();
    // 发送欢迎消息
    this.sendWelcomeMessage();
  },

  onShow() {
    this.syncUserAvatar();
  },

  syncUserAvatar() {
    const user = app.globalData.userInfo || {};
    this.setData({ userAvatar: user.avatarUrl || '' });
  },

  // 打开语桥 Agent（工具调用 + 运行时 Harness）
  goAgent() {
    wx.navigateTo({ url: '/pages/agent/agent' });
  },

  // 发送欢迎消息
  sendWelcomeMessage() {
    const welcomeContent = "你好，我是语桥 AI 康复助手。你可以和我进行情景对话、口语练习、语句纠错，也可以让我把表达改得更自然。";
    const welcomeMessage = {
      isUser: false,
      type: "text",
      content: welcomeContent,
      time: this.formatTime(new Date())
    };

    this.setData({
      messages: [welcomeMessage]
    }, () => {
      this.scrollToBottom();
    });
  },

  

  // 调用API获取回复
  async requestAiReply(userInput) {
    this.setData({ isLoading: true });

    // 更新对话历史
    this.data.conversationHistory.push({
      role: "user",
      content: userInput
    });

    try {
      const aiReply = await app.callDeepseekApi(this.data.conversationHistory);
      this.addMessage(false, "text", aiReply);
      this.data.conversationHistory.push({ role: "assistant", content: aiReply });
    } catch (error) {
      this.addMessage(false, "text", error.message || "抱歉，我暂时无法回应，请稍后再试");
    } finally {
      this.setData({ isLoading: false });
    }
  },

  // 处理API错误
  handleApiError(res) {
    let errorMessage = "抱歉，我暂时无法回应，请稍后再试";
    
    if (res.statusCode === 401) {
      errorMessage = "API密钥无效，请检查配置";
    } else if (res.statusCode === 429) {
      errorMessage = "请求过于频繁，请稍后再试";
    } else if (res.statusCode >= 500) {
      errorMessage = "服务器繁忙，请稍后再试";
    }
    
    this.addMessage(false, "text", errorMessage);
    console.error("API返回异常:", res.data);
  },

  // 输入框内容变化
  onInputChange(e) {
    const value = e.detail.value;
    this.setData({
      inputText: value,
      isSendButtonDisabled: !value.trim()
    });
  },

  // 发送文本消息
  sendText() {
    const text = this.data.inputText.trim();
    if (!text) return;

    // 添加用户消息
    this.data.messages.push({
      id: Date.now(),
      content: text,
      isUser: true,
      type: "text",
      time: this.formatTime(new Date())
    });

    // 清空输入框并更新按钮状态
    this.setData({
      inputText: '',
      isSendButtonDisabled: true,
      messages: this.data.messages
    });
    this.scrollToBottom(); // 确保滚动到底部
    // 调用AI接口获取回复
    this.requestAiReply(text);
  },

  // 停止录音
  stopRecording() {
    const { recorderManager } = this.data;
    if (!recorderManager) return;

    recorderManager.stop();
  },

  // 开始语音输入
  startVoiceInput() {
    const recorderManager = wx.getRecorderManager();
    this.setData({ recorderManager, isRecording: true });

    recorderManager.onStart(() => {
      console.log('录音开始');
      wx.showToast({ title: '开始录音...', icon: 'none' });
    });

    recorderManager.onStop((res) => {
      console.log('录音结束', res);
      this.setData({ isRecording: false });

      const { tempFilePath } = res;
      // 上传录音文件
      wx.cloud.uploadFile({
        cloudPath: `voice_input/${Date.now()}_${Math.random().toString(36).substring(2)}.pcm`,
        filePath: tempFilePath,
        success: (uploadRes) => {
          this.processVoiceInput(uploadRes.fileID);
        },
        fail: (err) => {
          console.error('录音上传失败', err);
          this.showToast('录音保存失败', 'error');
        }
      });
    });

    recorderManager.onError((err) => {
      console.error('录音失败', err);
      this.setData({ isRecording: false });
      this.showToast('录音失败，请重试', 'error');
    });

    const options = {
      duration: 60000,
      sampleRate: 16000,
      numberOfChannels: 1,
      encodeBitRate: 48000,
      format: 'PCM',
      frameSize: 50
    };

    recorderManager.start(options);
  },

  // 处理语音输入识别
  processVoiceInput(fileID) {
    wx.showLoading({ title: '识别中...' });

    wx.cloud.callFunction({
      name: 'speechService',
      data: {
        action: 'recognize',
        voiceFilePath: fileID
      },
      success: (res) => {
        wx.hideLoading();
        const recognizedText = res.result.text || res.result.recognitionText;

        if (recognizedText && recognizedText.trim()) {
          // 不显示用户消息，直接调用AI获取回复
          this.requestAiReply(recognizedText.trim());
          wx.showToast({ title: '识别成功', icon: 'success' });
        } else {
          this.showToast('未能识别语音，请重试', 'warning');
        }
      },
      fail: (err) => {
        wx.hideLoading();
        console.error('语音识别失败', err);
        this.showToast('语音识别失败，请重试', 'error');
      }
    });
  },

  // 文字转语音通过云函数代理，客户端不保存第三方密钥。
  async speakText(e) {
    const text = e.currentTarget.dataset.text;
    const messageId = e.currentTarget.dataset.id;

    if (!text) return;

    // 如果正在播放这条消息，则停止播放
    if (this.data.playingAudioId === messageId) {
      this.stopAudio();
      return;
    }

    // 如果正在播放其他音频，先停止
    if (this.data.innerAudioContext) {
      this.stopAudio();
    }

    wx.showLoading({ title: '生成发音中...' });
    try {
      const innerAudioContext = await synthesizeAndPlay(text, {
        onPlay: () => this.setData({ playingAudioId: messageId }),
        onEnded: () => this.setData({ innerAudioContext: null, playingAudioId: null }),
        onError: () => {
          this.setData({ innerAudioContext: null, playingAudioId: null });
          wx.showToast({ title: '播放失败，请重试', icon: 'none' });
        }
      });
      this.setData({ innerAudioContext });
    } catch (error) {
      wx.showToast({ title: error.message || '发音生成失败', icon: 'none' });
    } finally {
      wx.hideLoading();
    }
  },

  // 停止音频播放
  stopAudio() {
    const { innerAudioContext } = this.data;
    if (innerAudioContext) {
      innerAudioContext.stop();
      innerAudioContext.destroy();
      this.setData({
        innerAudioContext: null,
        playingAudioId: null
      });
    }
  },

  // 添加消息到列表
  addMessage(isUser, type, content) {
    // 去除Markdown格式（**加粗**、*斜体*等）
    const cleanContent = this.removeMarkdown(content);
    
    const newMessage = {
      isUser,
      type,
      content: cleanContent,
      time: this.formatTime(new Date())
    };

    this.setData({
      messages: [...this.data.messages, newMessage]
    }, () => {
      this.scrollToBottom();
    });
  },

  // 去除Markdown格式
  removeMarkdown(text) {
    if (!text) return '';
    return text
      // 去除 **加粗** 格式
      .replace(/\*\*(.*?)\*\*/g, '$1')
      // 去除 *斜体* 格式
      .replace(/\*(.*?)\*/g, '$1')
      // 去除 ___斜体___ 格式
      .replace(/___(.*?)___/g, '$1')
      // 去除 ~~删除线~~ 格式
      .replace(/~~(.*?)~~/g, '$1')
      // 去除 `行内代码` 格式
      .replace(/`(.*?)`/g, '$1')
      // 去除 # 标题标记
      .replace(/^#{1,6}\s+/gm, '')
      // 去除 - 列表标记
      .replace(/^[-*]\s+/gm, '')
      // 去除 > 引用标记
      .replace(/^>\s+/gm, '')
      // 去除多余的换行（保留最多2个连续换行）
      .replace(/\n{3,}/g, '\n\n')
      .trim();
  },

  // 滚动到最新消息
  scrollToBottom() {
    setTimeout(() => {
      wx.createSelectorQuery().select('.chat-area').boundingClientRect((rect) => {
        if (rect) {
          this.setData({
            scrollTop: rect.scrollHeight
          });
        }
      }).exec();
    }, 100);
  },

  // 格式化时间显示
  formatTime(date) {
    const hours = date.getHours().toString().padStart(2, '0');
    const minutes = date.getMinutes().toString().padStart(2, '0');
    return `${hours}:${minutes}`;
  },

  // 显示提示信息
  showToast(text) {
    this.setData({
      showToast: true,
      toastText: text
    });

    setTimeout(() => {
      this.setData({ showToast: false });
    }, 2000);
  },

  // 页面卸载时停止音频播放
  onUnload() {
    this.stopAudio();
    this.stopRecording();
  },

  // 页面隐藏时停止音频播放
  onHide() {
    this.stopAudio();
    this.stopRecording();
  },

  // 清空对话
  clearConversation() {
    wx.showModal({
      title: '确认清空',
      content: '确定要清空所有对话记录吗？',
      success: (res) => {
        if (res.confirm) {
          this.setData({
            messages: [],
            conversationHistory: [
              {
                role: "system",
                content: "你是一个友好的AI助手，请用自然、亲切的语气与用户对话。回答要简洁明了，富有帮助性。"
              }
            ]
          });
          this.sendWelcomeMessage();
          this.showToast("对话已清空");
        }
      }
    });
  },

  // 加载更多历史消息
  loadMore() {
    console.log("加载更多消息");
  }
});
