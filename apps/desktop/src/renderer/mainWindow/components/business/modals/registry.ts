/**
 * 弹窗注册表对象
 *
 * 独立文件，不 import modalManager，避免循环依赖。
 * modalManager.ts 通过 `import type` 引用此对象推导类型。
 * modals/index.ts 引用此对象执行运行时注册。
 *
 * 添加新弹窗：在下方 import 并加入 modalRegistry 即可。
 */
import ExampleModal from './ExampleModal';
import ConfirmModal from './ConfirmModal';
import PluginInstallModal from './PluginModal/PluginInstallModal';
import PluginImportModal from './PluginModal/PluginImportModal';
import PluginUserVariableModal from './PluginModal/PluginUserVariableModal';
import PluginDescriptionModal from './PluginModal/PluginDescriptionModal';
import PluginSubscriptionModal from './PluginModal/PluginSubscriptionModal';
import PluginSourceRedirectModal from './PluginModal/PluginSourceRedirectModal';
import PluginAliasModal from './PluginModal/PluginAliasModal';
import PluginGroupRecommendModal from './PluginModal/PluginGroupRecommendModal';
import AddMusicToPlaylistModal from './AddMusicToPlaylistModal';
import CreatePlaylistModal from './CreatePlaylistModal';
import RenamePlaylistModal from './RenamePlaylistModal';
import TextModal from './TextModal';
import SearchLyricModal from './SearchLyricModal';
import ChangeSourceModal from './ChangeSourceModal';
import ScanFolderModal from './ScanFolderModal';
import ThemeDetailModal from './ThemeDetailModal';
import UpdateModal from './UpdateModal';
import BackupProgressModal from './BackupProgressModal';
import LegacyMigrationModal from './LegacyMigrationModal';
import EditMusicMetaModal from './EditMusicMetaModal';
import MusicInfoModal from './MusicInfoModal';
import EffectPackImportModal from './EffectPackImportModal';
import SourceRepairConfirmModal from './SourceRepairConfirmModal';

export const modalRegistry = {
    ExampleModal,
    ConfirmModal,
    PluginInstallModal,
    PluginImportModal,
    PluginUserVariableModal,
    PluginDescriptionModal,
    PluginSubscriptionModal,
    PluginSourceRedirectModal,
    PluginAliasModal,
    PluginGroupRecommendModal,
    AddMusicToPlaylistModal: AddMusicToPlaylistModal,
    CreatePlaylistModal: CreatePlaylistModal,
    RenamePlaylistModal: RenamePlaylistModal,
    TextModal,
    SearchLyricModal,
    ChangeSourceModal,
    ScanFolderModal,
    ThemeDetailModal,
    UpdateModal,
    BackupProgressModal,
    LegacyMigrationModal,
    EditMusicMetaModal,
    MusicInfoModal,
    EffectPackImportModal,
    SourceRepairConfirmModal,
} as const;
