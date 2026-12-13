import { Linking, ScrollView, StyleSheet } from 'react-native';

import { AppBar } from '@/components/layout/AppBar';
import { PaperPane } from '@/components/layout/PaperPane';
import { Screen } from '@/components/layout/Screen';
import { showToast } from '@/components/overlay';
import { Icon } from '@/components/ui/Icon';
import { ListItem } from '@/components/ui/ListItem';
import { Section } from '@/components/ui/Section';
import { Text } from '@/components/ui/Text';
import { layout, space } from '@/design';
import { useBackAction } from '@/hooks/useBackAction';
import { useContentColumn } from '@/hooks/useContentColumn';
import { useT } from '@/i18n';
import { showThirdPartyLicensesPanel } from '@/widgets/overlays/ThirdPartyLicensesPanel';

import { AppIdentity } from './components/AppIdentity';

/** 开源协议全文：以原作者仓库中的 LICENSE 为准，保留出处是协议要求 */
const LICENSE_URL =
    'https://github.com/maotoumao/MusicFree/blob/master/LICENSE';

/** package.json 的 license 字段实值；不写已废弃的 AGPL-3.0 */
const LICENSE_SPDX_ID = 'AGPL-3.0-only';

/**
 * 关于页：应用身份、版本与开源许可
 * 页面上的每个链接都是编译期常量，故直接打开浏览器，不弹「谨防钓鱼」确认
 */
export default function AboutScreen() {
    const t = useT();
    const back = useBackAction();
    // 平板：整页是一次线性阅读，限阅读宽（手机 undefined，样式原样）
    const column = useContentColumn('reading');

    const openLink = (url: string) => {
        Linking.openURL(url).catch(() => {
            showToast(t('feedback.openLinkFailed'), { type: 'error' });
        });
    };

    const externalLinkIcon = (
        <Icon name="external-link" size="md" color="textDisabled" />
    );
    const detailIcon = (
        <Icon name="chevron-right" size="md" color="textDisabled" />
    );

    return (
        <Screen edges={['bottom']}>
            <AppBar
                title={t('common.about')}
                leading={back}
                contentWidth="reading"
            />
            <PaperPane width="reading">
                <ScrollView
                    contentContainerStyle={
                        column ? [styles.content, column] : styles.content
                    }
                >
                    <AppIdentity />

                    <Section title={t('about.section.terms')}>
                        <ListItem
                            title={<Text>{t('about.license')}</Text>}
                            subtitle={
                                <Text size="sm" color="textSecondary">
                                    {LICENSE_SPDX_ID}
                                </Text>
                            }
                            trailing={externalLinkIcon}
                            trailingInline
                            onPress={() => openLink(LICENSE_URL)}
                            accessibilityHint={t('about.a11y.externalLinkHint')}
                        />
                        <ListItem
                            title={<Text>{t('about.thirdPartyLicenses')}</Text>}
                            trailing={detailIcon}
                            trailingInline
                            dense
                            onPress={() => {
                                showThirdPartyLicensesPanel().catch(() => {});
                            }}
                            accessibilityHint={t('about.a11y.detailHint')}
                        />
                    </Section>
                </ScrollView>
            </PaperPane>
        </Screen>
    );
}

const styles = StyleSheet.create({
    // 宽屏限宽居中：整页是一次线性阅读，行宽再长只会让眼睛来回扫
    content: {
        gap: space.lg,
        paddingBottom: space['3xl'],
        width: '100%',
        maxWidth: layout.listContentMaxWidth,
        alignSelf: 'center',
    },
});
