export const email = 'alex@example.com';
export const labels = ['Social', 'Updates', 'Forums', 'Shopping', 'Promotions'];

const notes = [
  [
    'Maya Chen',
    'Northstar · final design review',
    'I moved the review to 2 PM so the Berlin team can join. Could you walk us through the new inbox?',
    '10:42 AM',
    'Social',
  ],
  [
    'Linear',
    'Weekly digest for Studio',
    'You completed 12 issues this week. Two projects are ready for review.',
    '10:18 AM',
    'Updates',
  ],
  [
    'Noah Park',
    'Weekend photo walk',
    'The ferry leaves at eight. I’ll bring a spare roll of film and the little light meter.',
    '9:56 AM',
    'Social',
  ],
  [
    'GitHub',
    '[orbit/web] Simplify route transitions',
    'Ari approved your pull request. All three checks have passed.',
    '9:24 AM',
    'Updates',
  ],
  [
    'Figma',
    'Lena mentioned you in Glass UI',
    '“Can we bring the contrast up a little on these labels?”',
    '8:37 AM',
    'Updates',
  ],
  [
    'Field Notes',
    'Your order is on its way',
    'Your pocket notebooks have left our Chicago studio. Estimated delivery is Friday.',
    '8:02 AM',
    'Shopping',
  ],
  [
    'Sam Rivera',
    'Notes from yesterday',
    'The direction feels right. Let’s keep the smaller navigation and test it with longer titles.',
    'Yesterday',
    '',
  ],
  [
    'Type Club',
    'Choosing a mono for small screens',
    'A new reply in Typography by Jules. Have you tried a variable font with a taller x-height?',
    'Yesterday',
    'Forums',
  ],
  [
    'The Print Shop',
    'Winter edition is here',
    'Explore our new collection of risograph prints, available through January.',
    'Yesterday',
    'Promotions',
  ],
  [
    'Ellis Brooks',
    'January studio schedule',
    'Please add your preferred dates to the shared calendar by Thursday.',
    'Dec 26',
    '',
  ],
  ['Me', 'Re: Studio keys', 'I left the spare set with the front desk.', 'Dec 25', '', 'Sent'],
  [
    'Me',
    'Product launch checklist',
    'Before we publish the release notes, let’s confirm the mobile screenshots.',
    'Dec 24',
    '',
    'Drafts',
  ],
  ['Me', 'Trip itinerary', 'Friday train at 7:30, check in after lunch.', 'Dec 23', '', 'Drafts'],
  [
    'Ada Wong',
    'Presentation slides',
    'Here are the notes from our last session.',
    'Dec 22',
    'Social',
    'Archive',
  ],
  ['Events', 'Workshop cancelled', 'The workshop has been cancelled.', 'Dec 21', 'Updates', 'Trash'],
];

export function mailbox() {
  const rows = [...notes];
  for (let n = 48; n; n--) {
    rows.push([
      'Studio Dispatch',
      'Field journal #' + n + ' · ' + ['Process', 'Photography', 'Type', 'Tools'][n % 4],
      'A studio notebook with sketches and reading recommendations from week ' + n + '.',
      'Week ' + n,
      'Updates',
    ]);
  }
  return rows.map(([sender, subject, snippet, time, label, folder = 'Inbox'], i) => {
    const from = sender === 'Me' ? email : sender.toLowerCase().replaceAll(' ', '.') + '@example.com';
    const to = [sender === 'Me' ? 'maya.chen@example.com' : email];
    const message = { sender, email: from, date: time, text: snippet };
    const messages = [message];
    if (i === 0) {
      messages.unshift(
        {
          sender,
          email: from,
          date: 'Yesterday, 3:15 PM',
          text: 'Can we make time for one more design review before the handoff?',
        },
        {
          sender: 'Me',
          email,
          date: 'Yesterday, 4:06 PM',
          text: 'Absolutely. I can show the keyboard shortcuts and the new mobile layout.',
        },
      );
      message.text =
        'Hi Alex,\n\n' +
        snippet +
        '\n\nI’d love to spend the last ten minutes on the mobile flow. We can collect any remaining feedback in the file.\n\nThanks,\nMaya';
      message.html =
        '<article style="padding:20px;background:#f5fff9;color:#123;font:16px/1.6 system-ui"><b>Hi Alex,</b><p>' +
        snippet +
        '</p><p>I’d love to spend the last ten minutes on the mobile flow. We can collect any remaining feedback in the file.</p>Thanks,<br>Maya</article>';
    }
    if (i === 1) {
      message.text = '';
      message.html =
        '<article style="padding:24px;background:#202431;color:white;font:16px/1.6 system-ui"><h2>Studio / Weekly digest</h2>' +
        snippet +
        '</article>';
    }
    return {
      id: 'sample-' + i,
      folder,
      sender,
      email: from,
      to,
      subject,
      snippet,
      time,
      unread: [0, 1, 3, 5, 8, 9, 18, 22].includes(i),
      starred: [0, 2, 6, 13].includes(i),
      labels: label ? [label] : [],
      messages,
    };
  });
}
