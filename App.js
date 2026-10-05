import React, { useState, useCallback } from 'react';
import {
  View,
  Text,
  TextInput,
  TouchableOpacity,
  FlatList,
  Image,
  Modal,
  ActivityIndicator,
  Alert,
  StyleSheet,
  StatusBar,
  SafeAreaView,
  Linking,
} from 'react-native';
import { API_BASE } from '../constants/api';

const NUM_COLUMNS = 4;

export default function HomeScreen() {
  const [url, setUrl] = useState('');
  const [loading, setLoading] = useState(false);
  const [extracting, setExtracting] = useState(false);
  const [videoInfo, setVideoInfo] = useState(null);   // { thumbnail, videoTitle }
  const [stickers, setStickers] = useState([]);
  const [selected, setSelected] = useState(new Set());
  const [selectMode, setSelectMode] = useState(false);
  const [modalSticker, setModalSticker] = useState(null);

  // ─── Step 1: Find the TikTok video ───────────────────────────────────────────
  const handleSearch = useCallback(async () => {
    if (!url.trim()) return;
    setLoading(true);
    setVideoInfo(null);
    setStickers([]);
    setSelected(new Set());
    setSelectMode(false);

    try {
      const res = await fetch(`${API_BASE}/api/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Extraction failed');
      setVideoInfo({
        thumbnail: data.thumbnail,
        videoTitle: data.videoTitle,
        videoId: data.videoId,
        stickersAvailable: data.stickers.length,
      });
    } catch (err) {
      Alert.alert('Error', err.message);
    } finally {
      setLoading(false);
    }
  }, [url]);

  // ─── Step 2: Get the stickers ────────────────────────────────────────────────
  const handleGetStickers = useCallback(async () => {
    if (!videoInfo) return;
    setExtracting(true);
    setStickers([]);
    setSelected(new Set());
    setSelectMode(false);

    try {
      const res = await fetch(`${API_BASE}/api/extract`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ url: url.trim() }),
      });
      const data = await res.json();
      if (!res.ok) throw new Error(data.error || 'Extraction failed');
      if (data.stickers.length === 0) {
        Alert.alert('No stickers found', 'No sticker or GIF comments were found on this video.');
      }
      setStickers(data.stickers);
    } catch (err) {
      Alert.alert('Error', err.message);
    } finally {
      setExtracting(false);
    }
  }, [videoInfo, url]);

  // ─── Sticker tap ─────────────────────────────────────────────────────────────
  const handleStickerPress = useCallback((sticker) => {
    if (selectMode) {
      setSelected((prev) => {
        const next = new Set(prev);
        next.has(sticker.id) ? next.delete(sticker.id) : next.add(sticker.id);
        return next;
      });
    } else {
      setModalSticker(sticker);
    }
  }, [selectMode]);

  const handleStickerLongPress = useCallback((sticker) => {
    setSelectMode(true);
    setSelected(new Set([sticker.id]));
  }, []);

  // ─── WhatsApp share ──────────────────────────────────────────────────────────
  const shareToWhatsApp = useCallback((sticker) => {
    const stickerUrl = `${API_BASE}${sticker.url}`;
    const waUrl = `whatsapp://send?text=${encodeURIComponent(stickerUrl)}`;
    Linking.openURL(waUrl).catch(() => {
      Alert.alert('WhatsApp not found', 'Please install WhatsApp to share stickers.');
    });
    setModalSticker(null);
  }, []);

  const handleBatchWhatsApp = useCallback(() => {
    if (selected.size === 0) return;
    const chosen = stickers.filter((s) => selected.has(s.id));
    const urls = chosen.map((s) => `${API_BASE}${s.url}`).join('\n');
    Linking.openURL(`whatsapp://send?text=${encodeURIComponent(urls)}`).catch(() => {
      Alert.alert('WhatsApp not found', 'Please install WhatsApp to share stickers.');
    });
    setSelectMode(false);
    setSelected(new Set());
  }, [selected, stickers]);

  // ─── Render ──────────────────────────────────────────────────────────────────
  const renderSticker = useCallback(({ item }) => {
    const isSelected = selected.has(item.id);
    return (
      <TouchableOpacity
        style={[styles.stickerCell, isSelected && styles.stickerCellSelected]}
        onPress={() => handleStickerPress(item)}
        onLongPress={() => handleStickerLongPress(item)}
        activeOpacity={0.75}
      >
        <Image
          source={{ uri: `${API_BASE}${item.url}` }}
          style={styles.stickerImage}
          resizeMode="contain"
        />
        {isSelected && <View style={styles.checkmark}><Text style={styles.checkmarkText}>✓</Text></View>}
      </TouchableOpacity>
    );
  }, [selected, handleStickerPress, handleStickerLongPress]);

  return (
    <SafeAreaView style={styles.container}>
      <StatusBar barStyle="light-content" backgroundColor="#0f0f12" />

      {/* ── Header ── */}
      <View style={styles.header}>
        <Text style={styles.logo}>VEYLO</Text>
      </View>

      {/* ── URL Bar ── */}
      <View style={styles.searchRow}>
        <TextInput
          style={styles.input}
          value={url}
          onChangeText={setUrl}
          placeholder="Paste TikTok URL..."
          placeholderTextColor="#555"
          autoCapitalize="none"
          autoCorrect={false}
          returnKeyType="search"
          onSubmitEditing={handleSearch}
        />
        <TouchableOpacity style={styles.searchBtn} onPress={handleSearch} disabled={loading}>
          {loading
            ? <ActivityIndicator color="#fff" size="small" />
            : <Text style={styles.searchBtnText}>Search</Text>}
        </TouchableOpacity>
      </View>

      {/* ── Video Info Row ── */}
      {videoInfo && (
        <View style={styles.videoRow}>
          {videoInfo.thumbnail
            ? <Image source={{ uri: videoInfo.thumbnail }} style={styles.thumbnail} resizeMode="cover" />
            : <View style={styles.thumbnailPlaceholder}><Text style={styles.placeholderIcon}>🎵</Text></View>}
          <View style={styles.videoMeta}>
            <Text style={styles.videoTitle} numberOfLines={2}>
              {videoInfo.videoTitle || 'TikTok Video'}
            </Text>
            <TouchableOpacity style={styles.getBtn} onPress={handleGetStickers} disabled={extracting}>
              {extracting
                ? <ActivityIndicator color="#fff" size="small" />
                : <Text style={styles.getBtnText}>Get Stickers / GIFs</Text>}
            </TouchableOpacity>
          </View>
        </View>
      )}

      {/* ── Select Mode Bar ── */}
      {selectMode && (
        <View style={styles.selectBar}>
          <Text style={styles.selectCount}>{selected.size} selected</Text>
          <TouchableOpacity onPress={handleBatchWhatsApp} style={styles.selectActionBtn}>
            <Text style={styles.selectActionText}>Add to WhatsApp</Text>
          </TouchableOpacity>
          <TouchableOpacity onPress={() => { setSelectMode(false); setSelected(new Set()); }}>
            <Text style={styles.selectCancelText}>Cancel</Text>
          </TouchableOpacity>
        </View>
      )}

      {/* ── Sticker Grid ── */}
      {stickers.length > 0 && (
        <FlatList
          data={stickers}
          keyExtractor={(item) => item.id}
          numColumns={NUM_COLUMNS}
          renderItem={renderSticker}
          contentContainerStyle={styles.grid}
          showsVerticalScrollIndicator={false}
        />
      )}

      {/* ── Empty / Loading states ── */}
      {extracting && (
        <View style={styles.centeredMsg}>
          <ActivityIndicator color="#fe2c55" size="large" />
          <Text style={styles.centeredMsgText}>Scanning all comments...</Text>
        </View>
      )}
      {!extracting && videoInfo && stickers.length === 0 && !loading && (
        <View style={styles.centeredMsg}>
          <Text style={styles.centeredMsgText}>Press "Get Stickers / GIFs" to extract.</Text>
        </View>
      )}

      {/* ── Sticker Action Modal ── */}
      <Modal
        visible={modalSticker !== null}
        transparent
        animationType="fade"
        onRequestClose={() => setModalSticker(null)}
      >
        <TouchableOpacity style={styles.modalOverlay} activeOpacity={1} onPress={() => setModalSticker(null)}>
          <View style={styles.modalCard}>
            {modalSticker && (
              <Image
                source={{ uri: `${API_BASE}${modalSticker.url}` }}
                style={styles.modalPreview}
                resizeMode="contain"
              />
            )}
            {modalSticker?.commentText ? (
              <Text style={styles.modalCaption}>"{modalSticker.commentText}"</Text>
            ) : null}
            <TouchableOpacity style={styles.modalBtn} onPress={() => shareToWhatsApp(modalSticker)}>
              <Text style={styles.modalBtnText}>➕ Add to WhatsApp</Text>
            </TouchableOpacity>
            <TouchableOpacity style={styles.modalCancelBtn} onPress={() => setModalSticker(null)}>
              <Text style={styles.modalCancelText}>Close</Text>
            </TouchableOpacity>
          </View>
        </TouchableOpacity>
      </Modal>
    </SafeAreaView>
  );
}

const CELL_SIZE = 88;

const styles = StyleSheet.create({
  container: { flex: 1, backgroundColor: '#0f0f12' },

  header: { paddingHorizontal: 18, paddingTop: 10, paddingBottom: 4 },
  logo: { color: '#fe2c55', fontSize: 20, fontWeight: '900', letterSpacing: 3 },

  // Search row
  searchRow: { flexDirection: 'row', paddingHorizontal: 14, paddingVertical: 10, gap: 8 },
  input: {
    flex: 4,
    backgroundColor: '#1c1c24',
    borderRadius: 10,
    paddingHorizontal: 14,
    paddingVertical: 12,
    color: '#fff',
    fontSize: 14,
    borderWidth: 1,
    borderColor: '#2a2a36',
  },
  searchBtn: {
    flex: 1,
    backgroundColor: '#fe2c55',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    paddingVertical: 12,
  },
  searchBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

  // Video info row
  videoRow: {
    flexDirection: 'row',
    alignItems: 'center',
    marginHorizontal: 14,
    marginBottom: 12,
    backgroundColor: '#18181f',
    borderRadius: 12,
    padding: 10,
    gap: 12,
    borderWidth: 1,
    borderColor: '#2a2a36',
  },
  thumbnail: { width: 72, height: 72, borderRadius: 8, backgroundColor: '#111' },
  thumbnailPlaceholder: {
    width: 72, height: 72, borderRadius: 8, backgroundColor: '#1c1c24',
    alignItems: 'center', justifyContent: 'center',
  },
  placeholderIcon: { fontSize: 28 },
  videoMeta: { flex: 1, gap: 8 },
  videoTitle: { color: '#ccc', fontSize: 12, lineHeight: 16 },
  getBtn: {
    backgroundColor: '#fe2c55',
    borderRadius: 8,
    paddingVertical: 9,
    alignItems: 'center',
  },
  getBtnText: { color: '#fff', fontWeight: '700', fontSize: 13 },

  // Select bar
  selectBar: {
    flexDirection: 'row', alignItems: 'center', justifyContent: 'space-between',
    backgroundColor: '#1c1c24', paddingHorizontal: 16, paddingVertical: 10,
    borderBottomWidth: 1, borderColor: '#2a2a36',
  },
  selectCount: { color: '#fff', fontWeight: '700', fontSize: 13 },
  selectActionBtn: { backgroundColor: '#25d366', borderRadius: 8, paddingHorizontal: 12, paddingVertical: 6 },
  selectActionText: { color: '#fff', fontWeight: '700', fontSize: 13 },
  selectCancelText: { color: '#888', fontSize: 13 },

  // Grid
  grid: { paddingHorizontal: 10, paddingBottom: 20 },
  stickerCell: {
    flex: 1,
    margin: 4,
    height: CELL_SIZE,
    backgroundColor: '#18181f',
    borderRadius: 10,
    alignItems: 'center',
    justifyContent: 'center',
    borderWidth: 1,
    borderColor: '#2a2a36',
    overflow: 'hidden',
  },
  stickerCellSelected: { borderColor: '#fe2c55', borderWidth: 2 },
  stickerImage: { width: CELL_SIZE - 12, height: CELL_SIZE - 12 },
  checkmark: {
    position: 'absolute', top: 4, right: 4,
    backgroundColor: '#fe2c55', borderRadius: 10,
    width: 20, height: 20, alignItems: 'center', justifyContent: 'center',
  },
  checkmarkText: { color: '#fff', fontSize: 11, fontWeight: '900' },

  // Empty / loading
  centeredMsg: { flex: 1, alignItems: 'center', justifyContent: 'center', gap: 12 },
  centeredMsgText: { color: '#555', fontSize: 14, textAlign: 'center', paddingHorizontal: 40 },

  // Modal
  modalOverlay: {
    flex: 1, backgroundColor: 'rgba(0,0,0,0.75)',
    alignItems: 'center', justifyContent: 'center',
  },
  modalCard: {
    backgroundColor: '#18181f', borderRadius: 18, padding: 24,
    width: 280, alignItems: 'center', gap: 14,
    borderWidth: 1, borderColor: '#2a2a36',
  },
  modalPreview: { width: 180, height: 180 },
  modalCaption: { color: '#aaa', fontSize: 12, textAlign: 'center', fontStyle: 'italic' },
  modalBtn: {
    backgroundColor: '#25d366', borderRadius: 10,
    paddingVertical: 12, paddingHorizontal: 24, width: '100%', alignItems: 'center',
  },
  modalBtnText: { color: '#fff', fontWeight: '700', fontSize: 15 },
  modalCancelBtn: { paddingVertical: 8 },
  modalCancelText: { color: '#555', fontSize: 13 },
});
