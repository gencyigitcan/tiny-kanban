// ============================================================
//  Domain Types — shared across all modules
// ============================================================

export interface Subtask {
    id: string;
    text: string;
    done: boolean;
}

export interface Comment {
    id: string;
    text: string;
    createdAt: number;
    author?: string;
    authorId?: string;
}

export type Priority = 'high' | 'medium' | 'low';
export type Column = 'todo' | 'doing' | 'done' | string;
export type IssueType = 'task' | 'bug' | 'story' | 'incident' | 'improvement';

export interface BoardColumn {
    id: string;
    name: string;
    color?: string;
    wipLimit?: number;
    order: number;
    isDone?: boolean;
}

export type CustomFieldType = 'text' | 'number' | 'currency' | 'select' | 'checkbox';

export interface CustomFieldDefinition {
    id: string;
    name: string;
    type: CustomFieldType;
    options?: string[];
    unit?: string;
    required?: boolean;
    createdAt: number;
}

export interface WorklogEntry {
    id: string;
    cardId?: string;
    userId: string;
    userName: string;
    userAvatarColor?: string;
    date: string; // YYYY-MM-DD
    hours: number;
    description?: string;
    createdAt: number;
}

export interface CardAttachment {
    id: string;
    name: string;
    mimeType: string;
    size: number;
    url: string;
    storageKey?: string;
    dataUrl?: string;
    uploadedBy?: string;
    createdAt: number;
}

export interface Card {
    id: string;
    key: string;
    title: string;
    desc: string;
    issueType?: IssueType;
    assignee: string;
    priority: Priority;
    col: Column;
    startDate: string | null;
    dueDate: string | null;
    labels: string[];
    storyPoints: number | null;
    estimatedEffort: number | null;
    spentEffort: number | null;
    subtasks: Subtask[];
    comments: Comment[];
    worklogs?: WorklogEntry[];
    epicId: string | null;
    sprintId: string | null;
    createdAt: number;
    updatedAt?: number;
    reporterId?: string;
    reporterName?: string;
    reporterEmail?: string;
    attachments?: CardAttachment[];
    activity?: CardActivity[];
    blockedBy?: string[];
    blocks?: string[];
    dueNotificationSentAt?: number;
    customFields?: Record<string, any>;
    slaTargetHours?: number | null;
    slaDueAt?: number | null;
    slaCompletedAt?: number | null;
    slaBreached?: boolean;
    cancelled?: boolean;
    cancelReason?: string | null;
    cancelledAt?: number | null;
    cancelledBy?: { id: string; name: string; username: string } | null;
    recurrence?: {
        interval: 'daily' | 'weekly' | 'monthly';
        nextRunAt?: number | null;
    } | null;
}

export interface CardActivity {
    id: string;
    userId: string;
    username: string;
    name: string;
    action: ActivityAction | string;
    details: string;
    createdAt: number;
}

export interface Epic {
    id: string;
    name: string;
    color: string;
    createdAt: number;
}

export interface SprintCardSummary {
    id: string;
    key: string;
    title: string;
    col: string;
    colName?: string;
    assignee: string | null;
    storyPoints: number | null;
    estimatedEffort: number | null;
    spentEffort: number | null;
    isDone: boolean;
}

export interface SprintMemberMetric {
    userId?: string;
    username?: string;
    name: string;
    avatarColor?: string;
    assignedCardsCount: number;
    completedCardsCount: number;
    completedSP: number;
    estimatedEffort: number;
    spentEffort: number;
    effortVariance: number;
    completedCardKeys: string[];
}

export interface SprintCloseReport {
    sprintId: string;
    sprintName: string;
    startDate: string | null;
    endDate: string | null;
    closedAt: number;
    closedBy?: { id: string; name: string; username: string };
    totalCards: number;
    completedCardsCount: number;
    incompleteCardsCount: number;
    incompleteAction: 'backlog' | 'next_sprint';
    movedCardsCount: number;
    targetSprintId?: string | null;
    targetSprintName?: string | null;
    committedSP: number;
    completedSP: number;
    velocityPct: number;
    totalEstimatedEffort: number;
    totalSpentEffort: number;
    effortVariance: number;
    memberMetrics: SprintMemberMetric[];
    completedCards: SprintCardSummary[];
    incompleteCards: SprintCardSummary[];
}

export interface EmployeePerformanceSummary {
    name: string;
    username?: string;
    avatarColor?: string;
    assignedCount: number;
    completedCount: number;
    completionRatePct: number;
    totalSP: number;
    estimatedEffort: number;
    spentEffort: number;
    effortAccuracyPct: number;
    completedTickets: {
        id: string;
        key: string;
        title: string;
        sprintName?: string;
        completedAt?: number;
        spentEffort?: number;
        storyPoints?: number;
    }[];
}

export interface Sprint {
    id: string;
    name: string;
    startDate: string | null;
    endDate: string | null;
    active: boolean;
    status?: 'planned' | 'active' | 'closed';
    closedAt?: number | null;
    closedBy?: { id: string; name: string; username: string };
    report?: SprintCloseReport | null;
    createdAt: number;
}

export interface WorkspaceMember {
    userId: string;
    username: string;
    role: 'admin' | 'member';
}

export interface Workspace {
    id: string;
    name: string;
    type: 'personal' | 'team' | 'user';
    description?: string;
    ownerId?: string;
    members?: WorkspaceMember[];
    createdAt: number;
}

export interface User {
    id: string;
    username: string;
    email?: string;
    name: string;
    passwordHash: string;
    avatarColor: string;
    role?: 'superadmin' | 'admin' | 'user';
    status?: 'pending' | 'approved' | 'rejected';
    createdAt: number;
    lastLoginAt?: number;
    expiresAt?: number;
    tenantId?: string;
    workspaces?: string[];
    company?: string;
    weeklyCapacityHours?: number;
    emailPreferences?: EmailPreferences;
}

export interface Session {
    token: string;
    jti?: string;
    userId: string;
    expiresAt: number;
    tenantId?: string;
}

export interface Label {
    id: string;
    name: string;
    color: string;
    bg: string;
    createdAt: number;
}

export interface Notification {
    id: string;
    userId: string;
    senderId: string;
    senderName: string;
    cardId: string;
    cardTitle: string;
    text: string;
    read: boolean;
    createdAt: number;
    type?: string;
    email?: string;
    name?: string;
    demoStatus?: 'pending' | 'approved';
    pendingUserId?: string;
    requestStatus?: 'pending' | 'approved' | 'rejected';
}

export type ActivityAction =
    | 'LOGIN'
    | 'LOGOUT'
    | 'REGISTER_REQUEST'
    | 'USER_APPROVED'
    | 'USER_REJECTED'
    | 'USER_CREATED'
    | 'USER_DELETED'
    | 'CARD_CREATE'
    | 'CARD_UPDATE'
    | 'CARD_DELETE'
    | 'CARD_CANCEL'
    | 'CARD_MOVE'
    | 'CARD_VIEW'
    | 'CARD_COMMENT'
    | 'CARD_EFFORT'
    | 'CARD_WORKLOG'
    | 'SUBTASK_TOGGLE'
    | 'SUBTASK_ADD'
    | 'WORKSPACE_SWITCH'
    | 'WORKSPACE_CREATE'
    | 'WORKSPACE_UPDATE'
    | 'WORKSPACE_DELETE'
    | 'WORKSPACE_MEMBER_UPDATE'
    | 'COLUMN_CREATE'
    | 'COLUMN_UPDATE'
    | 'COLUMN_DELETE'
    | 'COLUMN_REORDER'
    | 'SPRINT_COMPLETE'
    | 'SPRINT_CREATE'
    | 'SPRINT_UPDATE'
    | 'SPRINT_DELETE';

export interface ActivityLog {
    id: string;
    userId: string;
    username: string;
    name: string;
    userRole: string;
    action: ActivityAction;
    entityType: 'auth' | 'card' | 'workspace' | 'user' | 'sprint';
    entityId?: string;
    details: string;
    workspaceId?: string;
    environment: string;
    createdAt: number;
}

export interface EmailPreferences {
    onCardCreate?: boolean;
    onCardMove?: boolean;
    onCardAssign?: boolean;
    onComment?: boolean;
    onSubtaskOrWorklog?: boolean;
    onSprintComplete?: boolean;
    onWeeklyDigest?: boolean;
}

export interface WorkspaceSettings {
    autoRolloverSprints?: boolean;
    defaultSprintDays?: number;
    emailNotificationsEnabled?: boolean;
    portalEnabled?: boolean;
    lastWeeklyDigestAt?: number;
    emailPreferences?: EmailPreferences;
}

export interface SavedView {
    id: string;
    name: string;
    ownerId: string;
    shared?: boolean;
    filters: {
        search?: string;
        priority?: string;
        epicId?: string;
        sprintId?: string;
        assignee?: string;
        issueType?: string;
        onlyMine?: boolean;
    };
    createdAt: number;
}

export interface DbSchema {
    cards: Card[];
    epics: Epic[];
    sprints: Sprint[];
    users: User[];
    sessions: Session[];
    labels: Label[];
    columns?: BoardColumn[];
    notifications: Notification[];
    taskCounter: number;
    workspaces?: Workspace[];
    logs?: ActivityLog[];
    customFields?: CustomFieldDefinition[];
    automations?: AutomationRule[];
    templates?: CardTemplate[];
    savedViews?: SavedView[];
    settings?: WorkspaceSettings;
}

export interface CardTemplate {
    id: string;
    name: string;
    description?: string;
    issueType?: IssueType;
    titleTemplate: string;
    descTemplate: string;
    priority?: Priority;
    labels?: string[];
    subtasks?: string[];
    createdAt: number;
}

export type AutomationTrigger = 
    | 'card_created'
    | 'status_changed'
    | 'priority_changed'
    | 'assignee_changed';

export type AutomationAction =
    | 'set_priority'
    | 'set_column'
    | 'add_label'
    | 'assign_user'
    | 'send_notification'
    | 'set_sla';

export interface AutomationRule {
    id: string;
    name: string;
    active: boolean;
    trigger: AutomationTrigger;
    triggerCondition?: {
        field?: string;
        operator?: 'equals' | 'not_equals' | 'contains';
        value?: any;
    };
    action: AutomationAction;
    actionConfig: {
        priority?: Priority;
        column?: string;
        labelId?: string;
        assignee?: string;
        notifyMessage?: string;
        message?: string;
        slaHours?: number;
        [key: string]: any;
    };
    createdAt: number;
    executionCount?: number;
}

export interface TenantMeta {
    id: string;
    name: string;
    type: 'personal' | 'team' | 'user';
    ownerId?: string;
    createdAt: number;
}

export interface TenantIndex {
    workspaces: Workspace[];
    userToTenants: Record<string, string[]>; // username -> workspaceIds
}


