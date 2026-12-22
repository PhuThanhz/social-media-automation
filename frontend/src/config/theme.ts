import { theme as antdTheme, type ThemeConfig } from 'antd';

/** Màu và kiểu dáng antd dùng chung cho toàn bộ phần mềm */
export const appTheme: ThemeConfig = {
  algorithm: antdTheme.darkAlgorithm,
  token: {
    colorPrimary: '#0a84ff',
    colorInfo: '#0a84ff',
    colorSuccess: '#30d158',
    colorWarning: '#ff9f0a',
    colorError: '#ff453a',
    borderRadius: 12,
    controlHeight: 36,
    controlHeightSM: 30,
    controlHeightLG: 44,
    fontSize: 14,
    fontSizeSM: 13,
    fontSizeLG: 16,
    fontSizeXL: 20,
    fontSizeHeading1: 30,
    fontSizeHeading2: 24,
    fontSizeHeading3: 20,
    fontSizeHeading4: 18,
    fontSizeHeading5: 16,
    fontFamily: "-apple-system, BlinkMacSystemFont, 'SF Pro Text', 'Be Vietnam Pro', 'Segoe UI', sans-serif",
    fontFamilyCode: "'JetBrains Mono', ui-monospace, SFMono-Regular, Menlo, monospace",
    colorBgBase: '#0b0b0c',
    colorBgLayout: '#0b0b0c',
    colorBgContainer: 'rgba(255, 255, 255, 0.08)',
    colorBgElevated: 'rgba(50, 60, 95, 0.9)',
    colorBorder: 'rgba(255, 255, 255, 0.12)',
    colorBorderSecondary: 'rgba(255, 255, 255, 0.12)',
    colorTextHeading: '#ffffff',
    colorText: '#f5f5f7',
    colorTextSecondary: 'rgba(240, 243, 252, 0.8)',
    colorTextTertiary: 'rgba(235, 235, 245, 0.64)',
    colorTextPlaceholder: 'rgba(235, 235, 245, 0.55)',
    boxShadowSecondary: '0 20px 55px rgba(0, 0, 0, 0.42)',
  },
  components: {
    Button: {
      fontWeight: 500,
      borderRadius: 10,
      contentFontSize: 14,
      contentFontSizeSM: 13,
      contentFontSizeLG: 15,
      controlHeightLG: 44,
      primaryShadow: 'none',
    },
    Card: {
      borderRadiusLG: 14,
      boxShadowTertiary: '0 1px 2px rgba(15, 23, 42, 0.04)',
    },
    Table: {
      borderRadius: 10,
      fontSize: 14,
      headerBg: 'rgba(255, 255, 255, 0.05)',
      headerColor: 'rgba(235, 235, 245, 0.6)',
      headerSplitColor: 'transparent',
      rowHoverBg: 'rgba(255, 255, 255, 0.06)',
      cellPaddingBlock: 14,
      cellPaddingInline: 16,
    },
    Tag: {
      borderRadius: 7,
      fontSizeSM: 12.5,
    },
    Menu: {
      itemBorderRadius: 10,
      itemHeight: 44,
      itemMarginInline: 8,
      fontSize: 14,
      iconSize: 16,
      groupTitleFontSize: 12,
      darkItemBg: 'transparent',
      darkItemSelectedBg: 'rgba(255, 255, 255, 0.16)',
      darkItemSelectedColor: '#ffffff',
    },
    Tabs: {
      itemColor: 'rgba(235, 235, 245, 0.68)',
      itemHoverColor: '#ffffff',
      itemSelectedColor: '#0a84ff',
      inkBarColor: '#0a84ff',
      titleFontSize: 14,
    },
    Segmented: {
      itemSelectedBg: 'rgba(255, 255, 255, 0.16)',
    },
    Modal: {
      contentBg: 'rgba(40, 49, 82, 0.8)',
      headerBg: 'transparent',
      borderRadiusLG: 16,
      titleFontSize: 18,
    },
    Drawer: {
      colorBgElevated: 'rgba(40, 49, 82, 0.8)',
    },
    Form: {
      labelFontSize: 13.5,
      labelColor: 'rgba(235, 235, 245, 0.8)',
    },
    Input: {
      colorBgContainer: 'rgba(255, 255, 255, 0.06)',
      activeBorderColor: '#0a84ff',
      hoverBorderColor: '#409cff',
    },
    Select: {
      colorBgContainer: 'rgba(255, 255, 255, 0.06)',
      colorBgElevated: 'rgba(50, 60, 95, 0.9)',
    },
    Alert: {
      borderRadiusLG: 14,
    },
    Statistic: {
      titleFontSize: 14,
      contentFontSize: 28,
    }
  }
};
